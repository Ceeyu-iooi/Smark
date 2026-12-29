import test, {after} from "node:test";
import {mkdtemp, rm, readdir, readFile, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import assert from "node:assert/strict";
const dir=await mkdtemp(join(tmpdir(),"smark-model-quote-"));
process.env.SEMANOTE_RUNTIME_ROOT=dir;
after(()=>rm(dir,{recursive:true,force:true}));
const {annotate}=await import("./agent.js");
import {validateResponse} from "./contract.js";
const cfg = {id:"fixture",apiKey:"unused",model:"fixture",baseUrl:"https://example.org/v1",timeoutSeconds:10};
async function run(text, evidence, subject, object, label, occurrence, semantic="TOPIC") {
  const req={text,tasks:["events","relations","semantic"],mode:"model",requestId:"quote-test",revisionId:"fixture-r1"};
  const row={itemText:evidence, label, ...(occurrence!==undefined&&{occurrence})};
  const payload={events:[{...row,roles:{subject:[subject],object:[object]}}],relations:[{...row,subject,object}]};
  const result=await annotate(req,cfg,{mode:"model",useCache:false,providerCall:async(_cfg,_text,_tasks,ctx)=>({
    payload:{...payload,semanticLabels:Object.fromEntries(ctx.semanticSegments.map((_,i)=>[i,semantic]))},log:{}
  })});
  validateResponse(req,result); return result.layers;
}
for (const [from,to,verb,aspect,prefix] of [
  ["乔楚","白露","拜访","","🌿"], ["印刷组","校对组","委托","了",""],
  ["𠀀青","知秋","访问","过",""], ["A组","B组","指导","",""]
]) {
  test("逐字分句引用保留主体和客体的第二处位置："+from, async()=>{
    const body=from+verb+aspect+to, text=prefix+body+"，"+body+"。";
    const x=await run(text,body,from,to,verb,1);
    for (const task of ["events","relations"]) {
      assert.equal(x[task].status,"success");
      const [item]=x[task].result.items;
      assert.equal(item.itemText,text);
      const roles=task==="events"?[item.roles.subject[0],item.roles.object[0]]:[item.subject,item.object];
      assert.deepEqual(roles.map(x=>x.spans[0].start),[from,to].map(v=>Array.from(text.slice(0,text.lastIndexOf(v))).length));
    }
  });
}
test("没有序号、序号越界、角色方向相反：不能成功或借邻句的位置", async()=>{
  for(const [text,quote,n] of [
    ["黎夏采访俞宁，黎夏采访俞宁。","黎夏采访俞宁",undefined],
    ["黎夏采访俞宁，黎夏采访俞宁。","黎夏采访俞宁",2],
    ["黎夏采访俞宁，俞宁采访黎夏。","俞宁采访黎夏",0],
    ["黎夏采访俞宁，俞宁采访黎夏。","采访",1],
  ]){
    const x=await run(text,quote,"黎夏","俞宁","采访",n,"UNRECOGNIZED");
    for(const task of ["events","relations","semantic"]) {assert.equal(x[task].status,"failed");assert.equal(x[task].result,null);}
  }
});

test("定位含表情后的第一处，以及带分隔符的末处，坐标始终为码点",async()=>{
  const text="📌林蔓访问童平，林蔓访问童平。";
  for (const [quote,n,start] of [["林蔓访问童平",0,1],["📌林蔓访问童平，",0,1],["林蔓访问童平。",0,8]]) {
    const layers=await run(text,quote,"林蔓","童平","访问",n);
    assert.equal(layers.relations.result.items[0].subject.spans[0].start,start);
    assert.equal(layers.events.result.items[0].roles.object[0].spans[0].start,start+4);
  }
});
test("旧缓存只重算有歧义的断言层，关键词和已验证的事件沿用",async()=>{
  const text="陆卓邀请原宁，陆卓邀请原宁。";
  const request={requestId:"cache-test",revisionId:"cache",text,tasks:["events","relations","keywords"],mode:"model"};
  const pair={subject:"陆卓",object:"原宁"}, row={itemText:"陆卓邀请原宁",label:"邀请",occurrence:1};
  const payload={events:[{...row,roles:pair}],relations:[{...row,...pair}],keywords:["陆卓"]};
  const calls=[];
  const once=async()=>annotate(request,cfg,{mode:"model",providerCall:async(_,__,tasks)=>{
    calls.push(tasks); return {payload,log:{}};
  }});
  await once();
  const files=(await readdir(join(dir,"annotation-cache"))).filter(name=>name.endsWith(".model.json"));
  assert.equal(files.length,1);
  const path=join(dir,"annotation-cache",files[0]);
  const legacy=JSON.parse(await readFile(path,"utf8"));
  delete legacy.relationsQuoteVersion;
  await writeFile(path,JSON.stringify(legacy));
  const repaired=await once();
  assert.deepEqual(calls[1],["relations"]);
  for(const t of request.tasks) assert.equal(repaired.layers[t].status,"success");
  await once();
  assert.equal(calls.length,2);
});
