import test from "node:test";
import assert from "node:assert/strict";
import { annotate } from "./agent.js";
import { positions, validateResponse } from "./contract.js";

const config={id:"offline",model:"fixture",apiKey:"fixture",baseUrl:"https://example.invalid/v1",timeoutSeconds:10,maxOutputTokens:2048};
const failure=code=>()=>{throw Object.assign(new Error("offline fixture"),{code});};
const payload=obj=>()=>({payload:obj,log:{}});
const nlp=(text,anchors)=>({engine:"hanlp-portable-1.8.6",stages:{rows:"ready"},
  rows:anchors.map(([word,label,n=0])=>{const at=positions(text,word)[n];assert.ok(Number.isInteger(at));return [at,at+Array.from(word).length,label];})});
async function run(text,evidence,mode,providerCall,previousResponse) {
  const req={requestId:"hybrid-final-local-ner",revisionId:"r1",text,mode,tasks:["ner","paragraphs"]};
  const out=await annotate(req,mode==="local"?null:config,{mode,useCache:false,autoRepair:false,localNlp:evidence,providerCall,previousResponse});
  validateResponse(req,out);return out;
}
const rows=r=>r.layers.ner.result?.items.map(i=>[i.itemText,i.label,i.spans[0].start]);
const at=(t,w,n=0)=>positions(t,w)[n];

test("whole hybrid fallback finalizes the same source dates and title exclusions as local NER",async()=>{
  const t="🧭《2044年2月6日》存档。齐林在2044年2月6日　08:27清点展品。";
  const e=nlp(t,[["2044年2月6日","TIME",0],["齐林","PERSON"],["6日　","ORGANIZATION"]]);
  const baseline=await run(t,e,"local",()=>assert.fail("local called provider"));
  assert.deepEqual(rows(baseline),[["《2044年2月6日》","WORK",1],["齐林","PERSON",at(t,"齐林")],["2044年2月6日　08:27","TIME",at(t,"2044年2月6日",1)]]);
  for(const code of ["providerUnavailable","providerTimeout","invalidJson"]){
    const out=await run(t,e,"hybrid",failure(code));
    assert.deepEqual(rows(out),rows(baseline),code);
    assert.deepEqual(out.execution.localFallbackLayers,["ner"]);
    assert.equal(out.execution.networkCalls,1);assert.equal(out.execution.repairCalls,0);
  }
});
test("removing the only title hint is not proof a failed remote NER scan was successful",async()=>{
  const t="《昨天》已售完。",e=nlp(t,[["昨天","TIME"]]);
  assert.deepEqual(rows(await run(t,e,"local",()=>assert.fail())),[["《昨天》","WORK",0]]);
  for(const [f,why] of [[failure("providerTimeout"),"providerTimeout"],[failure("invalidJson"),"invalidJson"],[payload({}),"missingLayer"],[payload({ner:[["昨天","UNKNOWN",0,0]]}),"invalidLabel"]]){
    const o=await run(t,e,"hybrid",f);
    assert.equal(o.layers.ner.status,"failed",why);assert.equal(o.layers.ner.error.code,why);
    assert.equal(o.execution.localFallbackLayers,undefined);
  }
  const empty=await run(t,e,"hybrid",payload({ner:[]}));
  assert.deepEqual(rows(empty),[]);assert.equal(empty.execution.localFallbackLayers,undefined);
});
test("anchor-only fallback keeps the actual second occurrence, not the first title mention",async()=>{
  const t="昨晚重读《明天》。车次改为明天。",e=nlp(t,[["明天","TIME",0],["明天","TIME",1]]);
  for(const reply of [{},{ner:[]}]) {
    const o=await run(t,e,"hybrid",payload(reply));
    assert.deepEqual(rows(o),[["《明天》","WORK",4],["明天","TIME",at(t,"明天",1)]]);assert.deepEqual(o.execution.localFallbackLayers,["ner"]);
  }
  const invalid=await run(t,e,"hybrid",payload({ner:[["明天","UNKNOWN",0,0]]}));
  assert.equal(invalid.layers.ner.status,"failed");assert.equal(invalid.layers.ner.error.code,"invalidLabel");
});
test("a valid remote line, a disagreement for review, refusals and saved layers stay distinct",async()=>{
  const t="《昨天》收录了陈亮的曲目。",e=nlp(t,[["昨天","TIME"],["陈亮","PERSON"]]);
  for (const mode of ["hybrid","model"]) {
    const o=await run(t,e,mode,payload({ner:[["昨天","TIME",0,0]]}));
    assert.deepEqual(rows(o),[["昨天","TIME",at(t,"昨天")]]);assert.equal(o.execution.localFallbackLayers,undefined);
  }
  const prior=await run(t,e,"hybrid",payload({ner:[["陈亮","PERSON",0,0],["不在文中","PERSON",0,0]]}));
  assert.equal(prior.layers.ner.status,"failed");assert.deepEqual(prior.entityReview.rows.map(r=>r.itemText),["陈亮"]);
  const retry=await run(t,e,"hybrid",failure("invalidJson"),prior);
  assert.deepEqual(retry.layers.paragraphs,prior.layers.paragraphs);assert.equal(retry.layers.ner.status,"failed");
  assert.equal(retry.entityReview.retainedFromPreviousAttempt,true);
  const refusal=await run(t,e,"hybrid",failure("providerRefusal"));
  assert.equal(refusal.layers.ner.status,"failed");assert.equal(refusal.execution.localFallbackLayers,undefined);
});
test("weaker policies do not use an anchor that disappears during finalization",async()=>{
  const t="《明天》展出。参观在2041年4月16日 07:28开始。";
  const e=nlp(t,[["明天","TIME"],["2041年4月16日","TIME"]]);
  const strong=await run(t,e,"hybrid",failure("providerTimeout"));
  assert.deepEqual(rows(strong),[["《明天》","WORK",0],["2041年4月16日 07:28","TIME",at(t,"2041年4月16日")]]);
  // Neither the removed title nor a superseded date span still anchors a
  // final row. Readable empty/missing and unreadable JSON have stricter policy.
  for(const [f,code] of [[failure("invalidJson"),"invalidJson"],[payload({}),"missingLayer"]]){
    const out=await run(t,e,"hybrid",f);
    assert.equal(out.layers.ner.status,"failed");assert.equal(out.layers.ner.error.code,code);
    assert.equal(out.execution.localFallbackLayers,undefined);
  }
  const empty=await run(t,e,"hybrid",payload({ner:[]}));
  // A separate pre-existing date rule can still interpret a valid empty reply.
  // This is not local fallback and must match the same callback with no hints.
  const independent=await run(t,null,"hybrid",payload({ner:[]}));
  assert.deepEqual(rows(empty),rows(independent));assert.equal(empty.execution.localFallbackLayers,undefined);
  const anchored=nlp(t,[["明天","TIME"],["2041年4月16日 07:28","TIME"]]);
  const grounded=await run(t,anchored,"hybrid",payload({}));
  assert.deepEqual(rows(grounded),rows(strong));
});
