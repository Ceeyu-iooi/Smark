import test from "node:test";
import assert from "node:assert/strict";
import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";
const q={requestId:"retry-review",revisionId:"r",mode:"hybrid",tasks:["ner","intent","sentiment","paragraphs"],
 text:"🌿黎亚寄件。卓明回了电话。体感有点玄。"};
const c={id:"fixture",apiKey:"fixture",model:"fixture",baseUrl:"https://fixture.invalid/v1",timeoutSeconds:10};
const call=payload=>async()=>({payload,log:{}});
const fault=code=>async()=>{throw Object.assign(new Error("synthetic"),{code})};
const oldPayload={ner:[["黎亚","PERSON",0,0],["图灵","PERSON",0,0]],
 intentLabels:[[0,"INFORM"],[1,"INFORM"]],sentimentLabels:[[0,"NEUTRAL"],[1,"NEUTRAL"]]};
const run=async({input=q,prior,provider=call(oldPayload),config=c,previousMode=prior?.execution.mode}={})=>{
 const result=await annotate(input,input.mode==="local"?null:config,{mode:input.mode,previousMode,
  previousResponse:prior,providerCall:provider,useCache:false});
 validateResponse(input,result);return result;
};
test("whole-transport retry keeps prior exact draft, all review issues, strict failures and prior source identity",async()=>{
 const prior=await run(),original=structuredClone(prior);
 assert.deepEqual(["ner","intent","sentiment"].map(task=>prior.editableDraft.tasks[task].items.length),[1,2,2]);
 for(const code of ["invalidJson","providerTimeout","providerUnavailable","incompleteCompletion"]){
  const next=await run({prior,provider:fault(code)});
  for(const task of ["ner","intent","sentiment"]){
   assert.equal(next.layers[task].status,"failed");assert.equal(next.layers[task].result,null);
   assert.deepEqual(next.editableDraft.tasks[task],prior.editableDraft.tasks[task]);
   assert.equal(next.layers[task].error.code,code);
  }
  assert.deepEqual(next.execution.retainedEditableDraftLayers,["ner","sentiment","intent"]);
  assert.deepEqual(next.layers.paragraphs,prior.layers.paragraphs);
  assert.deepEqual(prior,original);
  const another=await run({prior:next,provider:fault("invalidJson")});
  assert.deepEqual(another.editableDraft,next.editableDraft);
 }
});
test("fresh semantic missing result, refusal, or different route/provider/model must not reuse old candidates",async()=>{
 const prior=await run();
 for(const options of [
  {provider:call({})},{provider:fault("providerRefusal")},{provider:call({ner:[["捏造","PERSON",0,0]],intentLabels:[[0,"WRONG"]],sentimentLabels:[[0,"WRONG"]]})},
  {provider:fault("invalidJson"),config:{...c,id:"other"}},
  {provider:fault("invalidJson"),config:{...c,model:"other"}},
  {provider:fault("invalidJson"),input:{...q,mode:"local"}},
  {provider:fault("invalidJson"),input:{...q,mode:"model"}},
 ]){
  const next=await run({prior,...options});
  assert.equal(next.execution.retainedEditableDraftLayers,undefined);
  assert.ok(!next.editableDraft?.tasks.intent?.items.length);
  assert.ok(!next.editableDraft?.tasks.sentiment?.items.length);
 }
 for(const input of [{...q,revisionId:"new"},{...q,text:q.text+"新增。"}])
  await assert.rejects(run({prior,input,provider:fault("invalidJson")}),{code:"incompatibleRetry"});
});
test("fresh grounded candidate replaces historical draft instead of preferring it",async()=>{
 const prior=await run();
 const next=await run({prior,provider:call({ner:[["卓明","PERSON",1,0],["捏造","PERSON",1,0]],
  intentLabels:[[1,"INFORM"]],sentimentLabels:[[1,"NEUTRAL"]]})});
 assert.equal(next.execution.retainedEditableDraftLayers,undefined);
 assert.deepEqual(next.editableDraft.tasks.ner.items.map(x=>x.itemText),["卓明"]);
 assert.equal(next.editableDraft.tasks.intent.items.length,1);
 assert.equal(next.editableDraft.tasks.sentiment.items.length,1);
});
test("any fresh chunk payload prevents replay, even if another block failed transport",async()=>{
 const text=Array.from({length:20},(_,i)=>`第${i+1}段，云溪项目负责人向实验小组介绍第${i+1}项设备参数。`).join("");
 const input={...q,text,tasks:["intent"]},config={...c,maxOutputTokens:2048};
 const prior=await run({input,config,provider:async(_c,fragment,_,ctx)=>({payload:{intentLabels:ctx.sentences.map((s,i)=>i===0?"INFORM":null)},log:{}})});
 assert.ok(prior.editableDraft.tasks.intent.items.length>0);
 let calls=0;
 const next=await run({prior,input,config,provider:async()=>{
   calls++;if(calls===1)return {payload:{},log:{}};
   return fault("providerTimeout")();
 }});
 assert.ok(calls>1);assert.equal(next.execution.retainedEditableDraftLayers,undefined);
 assert.deepEqual(next.editableDraft.tasks.intent.items,[]);
});
test("conflict issues from previous valid receipt persist unchanged; invalid retention marker is rejected",async()=>{
 const input={...q,text:"订单已经提交。体感有点玄。订单已经提交。",tasks:["intent"]};
 const prior=await run({input,provider:call({intentLabels:[[0,"REQUEST"],[2,"INFORM"]]})});
 const fresh=await run({input,prior,provider:fault("providerTimeout")});
 // Local NLP still supplies a fresh candidate on this document, so prior
 // conflicting source is not silently introduced. A fresh row takes priority.
 assert.equal(fresh.execution.retainedEditableDraftLayers,undefined);
 const old=await run();
 const retained=await run({prior:old,provider:fault("providerTimeout")});
 for(const change of [r=>r.execution.retainedEditableDraftLayers.push("paragraphs"),r=>r.execution.retainedEditableDraftLayers=["intent","intent"],
   r=>r.layers.intent.error.code="invalidLabel",r=>r.layers.intent.attempts.splice(0,1)]){
  const bad=structuredClone(retained);change(bad);assert.throws(()=>validateResponse(q,bad),{code:"invalidEditableDraft"});
 }
});
