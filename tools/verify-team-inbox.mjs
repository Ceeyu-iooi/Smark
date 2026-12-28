/** A disposable localhost backend only. Creates fictional users/documents, never calls a model. */
import {randomBytes} from "node:crypto";
import assert from "node:assert/strict";
const url=new URL(process.env.SEMANOTE_TEST_URL??"http://127.0.0.1:18090");
if(process.env.SEMANOTE_ISOLATED_TEST!=="true" || !["127.0.0.1","localhost"].includes(url.hostname) || !process.env.SEMANOTE_TEST_PASSWORD)
  throw Error("Requires an isolated localhost database and its test administrator password");
async function http(cookie,path,body,expected=200) {
  const res=await fetch(new URL("/api/v1"+path,url),{method:body===undefined?"GET":"POST",headers:{"Content-Type":"application/json",...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  const json=await res.json();assert.ok((Array.isArray(expected)?expected:[expected]).includes(res.status),path+" "+res.status+" "+(json.error?.code??""));
  return {data:json,status:res.status,cookie:res.headers.get("set-cookie")?.split(";")[0]};
}
const admin=(await http(null,"/auth/login",{username:"admin",password:process.env.SEMANOTE_TEST_PASSWORD})).cookie;
const tag=randomBytes(4).toString("hex"), secret=randomBytes(16).toString("hex");
const makeUser=async(name)=>{
  const {data:user}=await http(admin,"/users",{username:name+"_"+tag,role:"member",password:secret});
  return {...user,cookie:(await http(null,"/auth/login",{username:user.username,password:secret})).cookie};
};
const author=await makeUser("writer"),reviewer=await makeUser("reviewer");
const entries=[];
for(const title of ["春日阅读计划","校园观察日志","夏季读书会"]) {
  const {data:doc}=await http(admin,"/documents",{title: title+" "+tag,text:"林青在星桥书屋登记新书。"},201);
  const {data:task}=await http(admin,"/assignments",{documentId:doc.id,assigneeId:author.id,reviewerId:reviewer.id});
  const {data:saved}=await http(author.cookie,"/documents/"+doc.id+"/snapshots",{rowVersion:doc.rowVersion,revisionId:doc.currentRevisionId,layers:{ner:[{itemText:"林青",label:"PERSON",spans:[{start:0,end:2}]}]},allowPartial:true});
  entries.push({id:task.id,expectedSnapshotId:saved.currentSnapshotId,rowVersion:1});
}
const rows=entries.sort((a,b)=>a.id.localeCompare(b.id));const endpoint="/assignments/submit-batch";
const state=async()=>new Map((await http(author.cookie,"/assignments")).data.map(t=>[t.id,t]));
await http(author.cookie,endpoint,{tasks:[]},400);
await http(author.cookie,endpoint,{tasks:[rows[0],rows[0]]},400);
await http(reviewer.cookie,endpoint,{tasks:rows},403);
await http(author.cookie,endpoint,{tasks:[rows[0],rows[1],{...rows[2],rowVersion:99}]},409);
await http(author.cookie,endpoint,{tasks:[rows[0],rows[1],{...rows[2],expectedSnapshotId:"previous"}]},409);
const before=await state();for(const e of rows){assert.equal(before.get(e.id).state,"assigned");assert.equal(before.get(e.id).rowVersion,1);}
assert.equal((await http(author.cookie,endpoint,{tasks:rows})).data.submitted,3);
await http(author.cookie,endpoint,{tasks:rows},409);
const after=await state();for(const e of rows){
  assert.equal(after.get(e.id).state,"submitted");assert.equal(after.get(e.id).rowVersion,2);assert.equal(after.get(e.id).snapshotId,e.expectedSnapshotId);
  assert.equal((await http(author.cookie,"/assignments/"+e.id+"/events")).data.filter(x=>x.toState==="submitted").length,1);
}
console.log("PASS: empty/duplicate guards, role gate, stale version + snapshot rollback, three pinned submissions, no duplicate events.");


// Normal last-click races through two browser-equivalent requests. Both request orders are
// deliberately different; shared tasks are completed once, and the other batch is atomic.
async function fixture(title) {
  const {data:doc}=await http(admin,"/documents",{title:title+" "+tag,text:"林青在星桥书屋领取借阅卡。"},201);
  const {data:task}=await http(admin,"/assignments",{documentId:doc.id,assigneeId:author.id,reviewerId:reviewer.id});
  const {data:saved}=await http(author.cookie,"/documents/"+doc.id+"/snapshots",{rowVersion:doc.rowVersion,revisionId:doc.currentRevisionId,layers:{ner:[{itemText:"林青",label:"PERSON",spans:[{start:0,end:2}]}]},allowPartial:true});
  return {ticket:{id:task.id,rowVersion:1,expectedSnapshotId:saved.currentSnapshotId},document:{id:doc.id,rowVersion:saved.rowVersion}};
}
for(let round=0;round<3;round++){
  const [a,b,c]=await Promise.all(["读书登记","文化展览","音乐社团"].map(fixture));
  const [left,right]=await Promise.all([
    http(author.cookie,endpoint,{tasks:[a.ticket,b.ticket]},[200,409]),
    http(author.cookie,endpoint,{tasks:[c.ticket,b.ticket]},[200,409])
  ]);
  assert.deepEqual([left.status,right.status].sort(),[200,409]);
  const expectedCompleted=left.status===200?[a,b]:[b,c];
  const other=left.status===200?c:a;
  const fresh=await state();
  for(const t of expectedCompleted)assert.equal(fresh.get(t.ticket.id).state,"submitted");
  assert.equal(fresh.get(other.ticket.id).state,"assigned");
  await http(author.cookie,endpoint,{tasks:[other.ticket]});
  for(const t of [a,b,c])assert.equal((await http(author.cookie,"/assignments/"+t.ticket.id+"/events")).data.filter(e=>e.toState==="submitted").length,1);
}

// Archive and submit may each win the document lock. A rejected batch must leave the
// unrelated selected task untouched. The archive endpoint is a normal versioned action.
for(let round=0;round<3;round++){
  const [a,b]=await Promise.all(["纸张回收","社区书报"].map(fixture));
  const [submit,archive]=await Promise.all([
    http(author.cookie,endpoint,{tasks:[a.ticket,b.ticket]},[200,409]),
    http(admin,"/documents/archive-selection",[a.document],200)
  ]);
  const latest=await state(), archived=(await http(admin,"/documents/"+a.document.id)).data;
  assert.ok(archived.archived);
  assert.equal(latest.get(b.ticket.id).state,submit.status===200?"submitted":"assigned");
  if(latest.has(a.ticket.id)) assert.equal(latest.get(a.ticket.id).state,submit.status===200?"submitted":"assigned");
  else assert.equal(latest.has(a.ticket.id),false); // Newer archive flow cancels assignment.
}
console.log("PASS: 3 overlapping submit-batch and 3 submit/archive races; only full batches commit, never duplicate events.");
