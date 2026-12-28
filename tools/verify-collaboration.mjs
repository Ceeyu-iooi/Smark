/** Real HTTP integration in a disposable database. Requires an explicit isolated-test marker. */
import { randomUUID, randomBytes } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
if(process.env.SEMANOTE_ISOLATED_TEST!=="true") throw new Error("Run only against a disposable database with SEMANOTE_ISOLATED_TEST=true");
const base=process.env.SEMANOTE_TEST_URL || "http://127.0.0.1:18090";
const password=process.env.SEMANOTE_TEST_PASSWORD;
if(!password) throw new Error("Provide the isolated test administrator password through the environment");
const checks=[],timings=[];
function check(name,condition){assert.ok(condition,name);checks.push(name);console.log("PASS "+name);}
async function call(cookie,path,body,method=body===undefined?"GET":"POST",expected=200){
  const start=performance.now();
  const response=await fetch(base+"/api/v1"+path,{method,headers:{"Content-Type":"application/json",...(cookie?{Cookie:cookie}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});
  const payload=await response.json(); timings.push({path:path.replace(/[a-f0-9-]{36}/g,":id"),ms:performance.now()-start,status:response.status});
  assert.equal(response.status,expected,`${method} ${path}: ${payload.error?.code||response.status}`);
  return {payload,cookie:response.headers.get("set-cookie")?.split(";")[0]};
}
async function login(username,secret){return (await call(null,"/auth/login",{username,password:secret})).cookie;}
const admin=await login("admin",password);
const noticeId="0.1.3.1-11";
const adminAccount=(await call(admin,"/auth/me")).payload;
await call(admin,"/auth/notices/"+noticeId,{userId:adminAccount.id});
await call(admin,"/auth/notices/"+noticeId,{userId:adminAccount.id});
check("current preview acknowledgement persists once",(await call(admin,"/auth/me")).payload.seenEditions.filter(value=>value===noticeId).length===1);
await call(admin,"/auth/notices/unknown-edition",{userId:adminAccount.id},"POST",400);

check("anonymous cannot read workspace",(await call(null,"/documents",undefined,"GET",401)).payload.error);
const secret=randomBytes(18).toString("hex");
await call(admin,"/users",{username:"visitor",password:secret,role:"member"});
const visitor=await login("visitor",secret);
check("member account created by administrator", (await call(visitor,"/auth/me")).payload.role==="member");
await call(visitor,"/users",undefined,"GET",403);
await call(visitor,"/assignments/batch",{documentIds:["x"]},"POST",403);
const temporary=(await call(visitor,"/documents",{title:"回收站验证",text:"星河小队编写操作手册。"},"POST",201)).payload;
const purge="/documents/"+temporary.id+"/purge";
await call(visitor,purge,{rowVersion:temporary.rowVersion},"POST",409);
const archivedRow=(await call(visitor,"/documents/"+temporary.id+"/archive",{archived:true,rowVersion:temporary.rowVersion})).payload;
await call(visitor,purge,{rowVersion:temporary.rowVersion},"POST",409);
check("purge requires trash and current version",(await call(visitor,purge,{rowVersion:archivedRow.rowVersion})).payload.deleted);
await call(visitor,"/documents/"+temporary.id,undefined,"GET",404);
const a=(await call(admin,"/users",{username:"annotator_a",password:secret,role:"member"})).payload;
const b=(await call(admin,"/users",{username:"annotator_b",password:secret,role:"member"})).payload;
const r=(await call(admin,"/users",{username:"reviewer",password:secret,role:"member"})).payload;
const userA=await login(a.username,secret),userB=await login(b.username,secret),reviewer=await login(r.username,secret);
check("new account has a library avatar", Number.isInteger(a.avatar) && a.avatar >= 0 && a.avatar < 8);
await call(userA,"/auth/avatar",{avatar:7});
check("avatar persists for this account", (await call(userA,"/auth/me")).payload.avatar === 7);
await call(userA,"/auth/avatar",{avatar:8},"POST",400);
const text="2026年12月10日，林青在星桥图书馆组织读书会。\n成员一起阅读，并记录讨论要点。📚";
const document=(await call(admin,"/documents",{title:"原创合成协作验证",text},"POST",201)).payload;
check("revision records the original actor", (await call(userA,"/documents/"+document.id+"/revisions")).payload.revisions[0].username === "admin");
await call(userA,"/documents/"+document.id+"/assistant",{remoteConsent:false},"POST",400);
const other=(await call(admin,"/documents",{title:"另一任务",text:"沈雨在新港公园整理观察笔记。"},"POST",201)).payload;
// Verify that selection is independent of pagination and never silently widens on write.
const firstPage = (await call(userA, "/documents?page=1&size=1&pending=true")).payload;
const selectedRows = (await call(userA, "/documents?selection=true&pending=true")).payload;
check("one preview page and full pending selection", firstPage.total === 2 && firstPage.rows.length === 1 &&
  selectedRows.length === 2 && !("searchText" in firstPage.rows[0]) && selectedRows.every(row => !("preview" in row)));
const selection = selectedRows.map(({id,rowVersion}) => ({id,rowVersion}));
await call(userA, "/documents/archive-selection", [selection[0], selection[0]], "POST", 400);
await call(userA, "/documents/archive-selection", [selection[0], {...selection[1],rowVersion:0}], "POST", 409);
check("archive conflicts preserve the entire selection", (await call(userB, "/documents?archived=true")).payload.total === 0);
await call(userA, "/documents/archive-selection", selection);
const trash = (await call(userB, "/documents?archived=true")).payload;
check("archive can be read back by a second member", trash.total === 2);
for (const row of trash.rows) await call(userB, "/documents/" + row.id + "/archive", {rowVersion:row.rowVersion,archived:false});
check("restored pinned item is readable", (await call(userA, "/documents/pinned?ids=" + document.id)).payload[0].id === document.id);
await call(admin,"/assignments/batch",{documentIds:[document.id,document.id],assigneeId:a.id,reviewerId:r.id},"POST",400);
await call(admin,"/assignments/batch",{documentIds:[document.id],assigneeId:a.id,reviewerId:r.id});
await call(admin,"/assignments/batch",{documentIds:[other.id,document.id],assigneeId:b.id,reviewerId:r.id},"POST",409);
check("conflicting batches never leave a partial assignment",(await call(admin,"/assignments")).payload.length===1);
await call(admin,"/assignments",{documentId:other.id,assigneeId:b.id,reviewerId:r.id});
// Reading, selection, and counts all originate in the same scoped query (never from client-supplied user ids).
await call(userB,"/documents?assignment=unassigned&selection=true",undefined,"GET",403);
await call(userA,"/documents?assignment=unknown",undefined,"GET",400);
const assigned=await call(userA,"/documents?assignment=mine&page=1&size=1");
check("my tasks page excludes another assignee",assigned.payload.total===1 && assigned.payload.rows[0].id===document.id);
check("full task selection uses the same identity", (await call(userB,"/documents?assignment=mine&selection=true")).payload.map(x=>x.id).join()===other.id);
const unallocated=(await call(admin,"/documents?assignment=unassigned&selection=true")).payload;
check("unassigned excludes active dispatches", !unallocated.some(x=>[document.id,other.id].includes(x.id)));
const fixture=(await call(admin,"/documents",{title:"合成回收生命周期",text:"演示组核对清单。"},"POST",201)).payload;
await call(admin,"/assignments",{documentId:fixture.id,assigneeId:a.id,reviewerId:r.id});
const trashUrl="/documents/"+fixture.id+"/archive";
await call(userB,trashUrl,{rowVersion:fixture.rowVersion,archived:true},"POST",403);
check("rejected third-party archive leaves dispatch intact",(await call(userA,"/assignments")).payload.some(x=>x.documentId===fixture.id));
const movedFixture=(await call(userA,trashUrl,{rowVersion:fixture.rowVersion,archived:true})).payload;
check("archiving retires dispatch for all participants",!(await call(admin,"/assignments")).payload.some(x=>x.documentId===fixture.id));
const returned=(await call(userA,trashUrl,{rowVersion:movedFixture.rowVersion,archived:false})).payload;
check("restore returns to shared unassigned pool",(await call(admin,"/documents?assignment=unassigned&selection=true")).payload.some(x=>x.id===fixture.id));
await call(admin,"/assignments",{documentId:fixture.id,assigneeId:b.id,reviewerId:r.id});
const discarded=(await call(admin,trashUrl,{rowVersion:returned.rowVersion,archived:true})).payload;
const allTrash=(await call(admin,"/documents?archived=true&selection=true")).payload;
check("full recycle selection includes reassigned-then-archived item",allTrash.some(x=>x.id===discarded.id));
check("historical occupation never blocks confirmed purge",(await call(admin,"/documents/purge-selection",[{id:discarded.id,rowVersion:discarded.rowVersion}])).payload.count===1);
await call(admin,"/documents/"+fixture.id,undefined,"GET",404);
check("unrelated assignments survive purge",(await call(admin,"/assignments")).payload.length===2);
check("members share workspace document list",(await call(userA,"/documents")).payload.length>=2);
await call(userB,`/documents/${document.id}`,undefined,"GET");
await call(userB,`/documents/${document.id}/revisions`,undefined,"GET");
check("shared roster",(await call(userA,"/team")).payload.length>=4);
await call(userA,"/users/"+b.id,{remove:true},"POST",403);
const extra=(await call(admin,"/users",{username:"temp_member",password:secret,role:"member"})).payload;
await call(admin,"/users/"+extra.id,{username:"account_new",role:"admin",password:secret+"X"});
check("renamed and promoted",(await call(admin,"/users")).payload.some(u=>u.username==="account_new" && u.role==="admin"));
await call(admin,"/users/"+extra.id,{remove:true});
check("removed member",(await call(userA,"/team")).payload.every(u=>u.id!==extra.id));
await call(userA,"/users",undefined,"GET",403);
await call(userA,"/assignments",{documentId:document.id,assigneeId:b.id,reviewerId:r.id},"POST",403);
await call(userA,"/settings/%6dodel",undefined,"GET");
check("workspace settings readable; account and dispatch remain administrative",true);
check("assignee can select sanitized providers",(await call(userA,"/models")).payload.providers.every(p=>!('apiKey' in p) && typeof p.hasApiKey==="boolean" && typeof p.baseUrl==="string" && Object.keys(p).every(k=>["id","name","model","baseUrl","hasApiKey"].includes(k))));
let task=(await call(userA,"/assignments")).payload.find(t=>t.documentId===document.id);
check("only the annotator sees the first step",task.nextAction==="annotate" &&
  (await call(reviewer,"/assignments")).payload.find(t=>t.id===task.id).nextAction==="wait");
check("account role does not imply task responsibility",task.participation==="assignee" &&
  task.responsibleId===a.id && task.snapshotState==="unsaved" &&
  (await call(admin,"/assignments")).payload.find(t=>t.id===task.id).participation==="observer");
await call(userA,`/assignments/${task.id}/transition`,{action:"submit",rowVersion:task.rowVersion},"POST",409);
const job=(await call(userA,"/jobs",{documentId:document.id,revisionId:document.currentRevisionId,requestId:randomUUID(),provider:"deepseek",tasks:["paragraphs"],remoteConsent:true},"POST",202)).payload;
let finished;
for(let i=0;i<80;i++){
  finished=(await call(userA,`/jobs/${job.id}`)).payload;
  if(!["queued","running"].includes(finished.state))break;
  await new Promise(resolve=>setTimeout(resolve,150));
}
check("Java to Node automatic paragraphs succeeds",finished.state==="success");
await call(userB,`/jobs/${job.id}`,undefined,"GET");
const annotated=(await call(userA,"/documents?annotated=true&selection=true")).payload;
const awaiting=(await call(userA,"/documents?pending=true&selection=true")).payload;
check("unsaved candidates are annotated, not pending",annotated.some(row=>row.id===document.id)&&!awaiting.some(row=>row.id===document.id));
let current=(await call(userA,`/documents/${document.id}`)).payload;
current=(await call(userA,`/documents/${document.id}/snapshots`,{rowVersion:current.rowVersion,revisionId:current.currentRevisionId,candidateId:job.id,allowPartial:true})).payload;
let snapshotId=current.currentSnapshotId;
check("saved candidate re-reads from database",(await call(userA,`/documents/${document.id}/snapshots/${snapshotId}`)).payload.id===snapshotId);
await call(userB,`/documents/${document.id}/snapshots/${snapshotId}`,undefined,"GET");
await call(userB,`/documents/${document.id}/exports/${snapshotId}`,undefined,"GET");
current=(await call(reviewer,`/documents/${document.id}/snapshots`,{rowVersion:current.rowVersion,revisionId:current.currentRevisionId,candidateId:job.id,allowPartial:true})).payload;
snapshotId=current.currentSnapshotId;
check("members share snapshot and export functions",true);
check("dispatch activity records actual actor",(await call(userA,"/activity")).payload.some(e=>e.documentId===document.id && e.username==="admin" && e.toState==="assigned"));
await call(userA,`/assignments/${task.id}/transition`,{action:"submit",rowVersion:task.rowVersion,expectedSnapshotId:"outdated"},"POST",409);
const submissions=await Promise.all(Array.from({length:8},async()=>{
  const response=await fetch(base+`/api/v1/assignments/${task.id}/transition`,{method:"POST",headers:{"Content-Type":"application/json",Cookie:userA},body:JSON.stringify({action:"submit",rowVersion:task.rowVersion,expectedSnapshotId:snapshotId})});
  await response.json();
  return response.status;
}));
check("concurrent duplicate submit commits exactly once",submissions.filter(code=>code===200).length===1 && submissions.filter(code=>code===409).length===7);
task=(await call(reviewer,"/assignments")).payload.find(t=>t.id===task.id);
check("reviewer receives the next action",task.nextAction==="review");
check("submission pins immutable snapshot",task.snapshotId===snapshotId && task.state==="submitted");
current=(await call(userA,`/documents/${document.id}/snapshots`,{rowVersion:current.rowVersion,revisionId:current.currentRevisionId,candidateId:job.id,allowPartial:true})).payload;
const handoff=(await call(reviewer,"/assignments")).payload.find(t=>t.id===task.id);
check("review still targets the pinned version after a shared edit",handoff.snapshotState==="changed" &&
  handoff.responsibleId===r.id && handoff.nextAction==="review" && handoff.participation==="reviewer");
check("later shared saves preserve submitted snapshot",(await call(reviewer,"/assignments")).payload.find(t=>t.id===task.id).snapshotId===snapshotId);
await call(userA,`/assignments/${task.id}/transition`,{action:"accept",rowVersion:task.rowVersion},"POST",403);
await call(reviewer,`/assignments/${task.id}/transition`,{action:"return",rowVersion:task.rowVersion,note:""},"POST",400);
await call(reviewer,`/assignments/${task.id}/transition`,{action:"return",rowVersion:task.rowVersion,note:"请核对分段边界"});
current=(await call(userA,`/documents/${document.id}`)).payload;
const corrected=(await call(userA,`/documents/${document.id}/snapshots`,{rowVersion:current.rowVersion,revisionId:current.currentRevisionId,layers:{ner:[{itemText:"林青",label:"PERSON",spans:[{start:12,end:14}]}]},allowPartial:true})).payload;
check("returned task accepts a new manual snapshot",corrected.snapshot.producerKind==="manual" && corrected.currentSnapshotId!==snapshotId);
task=(await call(userA,"/assignments")).payload[0];
await call(userA,`/assignments/${task.id}/transition`,{action:"submit",rowVersion:task.rowVersion});
task=(await call(reviewer,"/assignments")).payload.find(t=>t.id===task.id);
const approvals = await Promise.all(Array.from({length:6},async () => {
  const response=await fetch(base+`/api/v1/assignments/${task.id}/transition`,{method:"POST",headers:{"Content-Type":"application/json",Cookie:reviewer},body:JSON.stringify({action:"accept",rowVersion:task.rowVersion,note:"已核对"})});
  await response.json();
  return response.status;
}));
check("only one approval event survives concurrent reviews", approvals.filter(code=>code===200).length===1 && approvals.filter(code=>code===409).length===5);
check("accepted task has no next action", (await call(userA,"/assignments")).payload.find(t=>t.id===task.id).nextAction==="done");
const view = await call(userA,"/documents/"+document.id+"/assistant",{
  userId:a.id,localOnly:true,message:"导出标注 JSON",layers:{keywords:[{itemText:"读书会"}]},
  rowVersion:corrected.rowVersion,revisionId:corrected.currentRevisionId,version:""
});
check("local file without provider or cloud consent",view.payload.local===true && view.payload.view.layers.keywords[0].itemText==="读书会");
const reloaded=(await call(userA,"/documents/"+document.id+"/assistant?userId="+a.id)).payload;
check("chat view restored for its owner",reloaded.lines.at(-1).view.kind==="file");
check("second account sees a separate conversation",(await call(userB,"/documents/"+document.id+"/assistant?userId="+b.id)).payload.lines.length===0);
const chatPath="/documents/"+document.id+"/assistant";
const stop=await call(userA,chatPath+"/stop",{userId:a.id,requestId:randomUUID()});
check("stale stop does not affect committed turns",stop.payload.stopped===false);
const graphRequest={userId:a.id,localOnly:true,message:"查看事件关系图",layers:{events:[],relations:[]},
  rowVersion:corrected.rowVersion,revisionId:corrected.currentRevisionId,version:reloaded.version,requestId:randomUUID()};
const graphResponse=await fetch(base+"/api/v1"+chatPath+"/stream",{method:"POST",
  headers:{"Content-Type":"application/json",Cookie:userA},body:JSON.stringify(graphRequest)});
const frames=(await graphResponse.text()).trim().split("\n").map(row=>JSON.parse(row));
check("a local graph is a complete streamed turn",graphResponse.ok && frames.at(-1).result?.view?.kind==="graph");
await call(userA,chatPath,graphRequest,"POST",409);
const history=(await call(userA,`/assignments/${task.id}/events`)).payload;
check("return resubmit and acceptance persist audit history",history.length===5 && history.some(e=>e.toState==="assigned") && history.filter(e=>e.snapshotId===snapshotId).length===2 && history.filter(e=>e.snapshotId===corrected.currentSnapshotId).length===2);
check("statistics share the workspace scope",(await call(userA,"/statistics")).payload.documentCount>=2);
// Concurrent saves by different members must never overwrite each other.
const baseline=(await call(userB,"/documents/"+other.id)).payload;
const writes=await Promise.all([userA,userB,reviewer,admin].map(async cookie=>{
  const response=await fetch(base+"/api/v1/documents/"+other.id+"/snapshots",{
    method:"POST",headers:{"Content-Type":"application/json",Cookie:cookie},
    body:JSON.stringify({rowVersion:baseline.rowVersion,revisionId:baseline.currentRevisionId,
      layers:{keywords:[{itemText:"观察"}]},allowPartial:true})
  });
  return response.status;
}));
console.log("Concurrent save status",writes);
check("one shared save wins and three stale writers must reload",
  writes.filter(code=>code===200).length===1 && writes.filter(code=>code===409).length===3);
const response=await fetch(base+"/api/v1/auth/logout",{method:"POST",headers:{Cookie:userB,"Content-Type":"application/json"},body:"{}"});assert.equal(response.status,200);
await call(userB,"/documents",undefined,"GET",401);check("logout invalidates server session",true);
// Bounded synthetic load: four clients, not an Internet stress test.
const samples=[];const start=performance.now();
await Promise.all(Array.from({length:4},async()=>{for(let i=0;i<10;i++){const began=performance.now();await call(userA,"/documents");samples.push(performance.now()-began);}}));
samples.sort((a,b)=>a-b);
const performanceResult={scope:"40 reads / 4 clients / 2 synthetic documents",durationMs:performance.now()-start,p50Ms:samples[Math.floor(samples.length*.5)],p95Ms:samples[Math.floor(samples.length*.95)]};
let remoteResult=null;
if(process.argv.includes('--remote')){
  const document=(await call(admin,"/documents",{title:"原创合成模型联调",text:"2026年12月10日，林青在星桥图书馆举办读书会。陈禾表示非常喜欢这次活动，并请求下周继续举行。"},"POST",201)).payload;
  const tasks=["segmentation","keywords","pos","ner","paragraphs","relations","events","sentiment","intent","semantic","errors"];
  const remote=(await call(admin,"/jobs",{documentId:document.id,revisionId:document.currentRevisionId,requestId:randomUUID(),provider:"aliyun",tasks,remoteConsent:true},"POST",202)).payload;
  let result;
  for(let i=0;i<180;i++){
    result=(await call(admin,`/jobs/${remote.id}`)).payload;
    if(!["queued","running"].includes(result.state))break;
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  check("remote model returns a validated candidate",["success","partialFailure"].includes(result.state));
  remoteResult={state:result.state,layers:Object.fromEntries(Object.entries(result.response?.layers||{}).map(([name,layer])=>[name,layer.status])),execution:result.response?.execution};
  const current=(await call(admin,`/documents/${document.id}`)).payload;
  const saved=(await call(admin,`/documents/${document.id}/snapshots`,{rowVersion:current.rowVersion,revisionId:current.currentRevisionId,candidateId:remote.id,allowPartial:true})).payload;
  check("remote model candidate persists and exports",(await call(admin,`/documents/${document.id}/exports/${saved.currentSnapshotId}`)).payload.snapshot.id===saved.currentSnapshotId);
}
const receipt={checks,synthetic:true,performance:performanceResult,remote:remoteResult,apiSamples:timings.length+submissions.length+approvals.length+1};
await mkdir("profile/verification",{recursive:true});
await writeFile(process.env.SEMANOTE_TEST_RECEIPT||"profile/verification/collaboration.json",JSON.stringify(receipt,null,2)+"\n");
console.log(JSON.stringify(receipt));
