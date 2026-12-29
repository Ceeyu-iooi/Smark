import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {annotate,manual} from "./agent.js";
import {validateResponse,toRaw,taskTypes} from "./contract.js";
const c={id:"fixture",model:"fixture",apiKey:"offline",baseUrl:"https://example.org/v1",timeoutSeconds:10};
const q=(text,mode="local",tasks=taskTypes)=>({text,mode,tasks,requestId:"editable-safe",revisionId:"synthetic"});
async function run(request,payload){
 const r=await annotate(request,request.mode==="local"?null:c,{mode:request.mode,useCache:false,providerCall:async()=>({payload,log:{}})});
 validateResponse(request,r);return r;
}
test("all failed local layers receive a manual or editable draft while strictly valid layers retain original results",async()=>{
 const request=q("🔥订单已经提交。\r\n体感有点玄。");
 const r=await run(request);assert.equal(r.execution.networkCalls,0);
 const failed=r.effectiveTasks.filter(k=>r.layers[k].status==="failed");
 assert.ok(failed.length>=3);assert.deepEqual(Object.keys(r.editableDraft.tasks).sort(),failed.sort());
 assert.ok(!r.editableDraft.tasks.paragraphs);
 for(const task of ["sentiment","intent"]){
   const d=r.editableDraft.tasks[task];assert.equal(d.items.length,1);
   assert.equal(d.items[0].spans[0].start,0);assert.deepEqual(d.issues,[{start:10,end:16,reason:"missingSentence"}]);
   assert.equal(r.layers[task].result,null);
 }
 assert.ok(r.editableDraft.tasks.segmentation.items.length===0);
 assert.equal(r.editableDraft.tasks.pos.source,"manual");
 assert.ok(r.editableDraft.tasks.pos.issues.every(i=>i.reason==="dependencyUnavailable"));
});
test("hybrid local/model disagreement is highlighted as a conflicting source sentence, without a guessed label",async()=>{
 const request=q("订单已经提交。体感有点玄。订单已经提交。","hybrid",["intent","sentiment","paragraphs"]);
 const r=await run(request,{intentLabels:[[0,"REQUEST"],[2,"INFORM"]],sentimentLabels:[[0,"NEGATIVE"],[2,"NEUTRAL"]]});
 for(const task of ["intent","sentiment"]){
  const d=r.editableDraft.tasks[task];assert.equal(d.items.length,1);
  assert.deepEqual(d.issues,[{start:0,end:7,reason:"conflictingLabels"},{start:7,end:13,reason:"missingSentence"}]);
  assert.equal(d.items[0].spans[0].start,13);
 }
});
test("empty candidates permit a hand-made layer, partial candidates pass the real manual bridge without covering every sentence",async()=>{
 const request=q("订单已经提交。体感有点玄。","local",["intent","sentiment"]);
 const r=await run(request),layers={};
 for(const [task,d] of Object.entries(r.editableDraft.tasks))layers[task]=toRaw(task,d.items,request.text);
 const body={action:"manual",text:request.text,revisionId:request.revisionId,layers};
 // Exercise the production NDJSON entry, not a UI-only simulation.
 const process=spawnSync("node",["agent/bridge.mjs"],{input:JSON.stringify(body),encoding:"utf8"});
 assert.equal(process.status,0,process.stdout+process.stderr);
 const receipt=JSON.parse(process.stdout.trim().split("\n").at(-1));
 for(const task of ["intent","sentiment"]){
  assert.equal(receipt.layers[task].status,"success");assert.equal(receipt.layers[task].result.producerKind,"manual");
  assert.equal(receipt.layers[task].result.items.length,1);
 }
 const unknown=q("体感有点玄。","local",["intent"]);
 const u=await run(unknown);assert.deepEqual(u.editableDraft.tasks.intent.items,[]);
 assert.equal(manual({text:unknown.text,revisionId:unknown.revisionId,layers:{intent:[]}}).layers.intent.result.items.length,0);
});
test("source identity, exact sentence range, task set, missing coverage and canonical span tampering are rejected",async()=>{
 const request=q("订单已经提交。体感有点玄。","local",["intent","sentiment"]);
 const r=await run(request);
 for(const tamper of [
  x=>x.revisionId+="old",x=>x.textHash+="bad",x=>delete x.tasks.intent,
  x=>x.tasks.ner=x.tasks.intent,x=>x.tasks.intent.items[0].spans[0].start++,
  x=>x.tasks.intent.items[0].label="UNSUPPORTED",x=>x.tasks.intent.items.push(x.tasks.intent.items[0]),
  x=>x.tasks.intent.source="manual",x=>x.tasks.intent.source="model",
  x=>x.tasks.intent.issues[0].end--,x=>x.tasks.intent.issues[0].reason="fake",
  x=>x.tasks.intent.issues.push(x.tasks.intent.issues[0]),x=>x.tasks.intent.issues[0].reason="unverifiedCandidate",
  x=>x.tasks.intent.issues=[],x=>x.tasks.intent.items=[],
 ]){
  const bad=structuredClone(r);tamper(bad.editableDraft);assert.throws(()=>validateResponse(request,bad),{code:"invalidEditableDraft"});
 }
 const pure=q(request.text,"model",["intent","sentiment"]);
 const pureReceipt=await run(pure,{intentLabels:["OTHER"],sentimentLabels:["NEUTRAL"]});
 assert.equal(pureReceipt.editableDraft,undefined);
 const forged={...pureReceipt,editableDraft:r.editableDraft};
 assert.throws(()=>validateResponse(pure,forged),{code:"invalidEditableDraft"});
});
test("success-only jobs produce no draft and retain the same full automatic output",async()=>{
 const request=q("订单已经提交。","local",["intent","sentiment","paragraphs"]);
 const r=await run(request);assert.equal(r.status,"success");assert.equal(r.editableDraft,undefined);
});
test("legacy direct cross-mode retry discards advisory draft but validates all successful prior results; explicit provenance is strict",async()=>{
 const first=q("订单已经提交。体感有点玄。","local",["intent","paragraphs"]);
 const r=await run(first);const model={...first,mode:"model"};
 const rerun=(previousResponse,previousMode)=>annotate(model,c,{mode:"model",previousResponse,previousMode,
   providerCall:async()=>({payload:{intentLabels:["REQUEST","OTHER"]},log:{}}),useCache:false});
 const next=await rerun(r,undefined);validateResponse(model,next);
 assert.equal(next.layers.intent.status,"success");assert.equal(next.editableDraft,undefined);
 assert.deepEqual(next.layers.paragraphs,r.layers.paragraphs);
 assert.equal(next.layers.intent.result.items[0].label,"REQUEST");
 // Historical draft metadata is discarded only by old direct callers.
 const tamper=structuredClone(r);tamper.editableDraft.tasks.intent.items[0].label="BAD";
 assert.equal((await rerun(tamper,undefined)).layers.intent.result.items[0].label,"REQUEST");
 await assert.rejects(rerun(tamper,"local"),{code:"invalidEditableDraft"});
 await assert.rejects(rerun(r,"hybrid"),{code:"incompatibleRetry"});
 const invalid=structuredClone(r);invalid.layers.paragraphs.result.items[0].spans[0].start=1;
 await assert.rejects(rerun(invalid,undefined),{code:"invalidSavedSpan"});
 assert.equal((await rerun(r,"local")).layers.intent.status,"success");
});

test("local speech ignores isolated dates and closing punctuation without inventing labels",async()=>{
  const request=q("订单已经提交。2024年2月29日。）。订单已经提交。","local",["sentiment","intent"]);
  const r=await run(request);
  for(const task of request.tasks){
    const items=r.layers[task].result.items;
    assert.deepEqual(items.map(i=>i.spans[0].start),[0,20]);
    assert.ok(!r.editableDraft?.tasks[task]);
    const tampered=structuredClone(r);
    tampered.layers[task].result.items.pop();
    assert.throws(()=>validateResponse(request,tampered),{code:"incompleteLayer"});
  }
  assert.equal(r.execution.networkCalls,0);
});
test("real gaps stay reviewable alongside metadata, including after emoji",async()=>{
  const request=q("🔥订单已经提交。2024年2月29日。）。体感有点玄。","local",["sentiment","intent"]);
  const r=await run(request);
  for(const task of request.tasks){
    const draft=r.editableDraft.tasks[task];
    assert.equal(draft.items.length,1);
    assert.deepEqual(draft.issues,[{start:21,end:27,reason:"missingSentence"}]);
  }
});

test("switching mode to retry another layer retains locally validated speech gaps",async()=>{
  const request=q("订单已经提交。2024年2月29日。）。","local",["sentiment","intent","ner"]);
  const old=await run(request);
  assert.equal(old.layers.ner.status,"failed");
  const retry={...request,mode:"model"};
  const result=await annotate(retry,c,{mode:"model",previousMode:"local",previousResponse:old,
    useCache:false,providerCall:async()=>({payload:{ner:[]},log:{}})});
  validateResponse(retry,result);
  for(const task of ["sentiment","intent"])assert.deepEqual(result.layers[task],old.layers[task]);
});

test("structural exemptions never certify empty layers or erase unresolved content",async()=>{
  for(const text of ["2024年2月29日。）。","体感有点玄。2024年2月29日。）。"]){
    const r=await run(q(text,"local",["sentiment","intent"]));
    for(const task of ["sentiment","intent"]){
      assert.equal(r.layers[task].status,"failed");
      const {issues}=r.editableDraft.tasks[task];
      assert.ok(issues.length);
      if(text.startsWith("体感")) assert.deepEqual(issues,[{start:0,end:6,reason:"missingSentence"}]);
    }
  }
});
