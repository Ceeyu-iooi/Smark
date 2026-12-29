import test from "node:test";
import assert from "node:assert/strict";
import {sourceSentenceRanges,sourceSentences} from "./grounding.js";
import {localSixItems,localSpeechPartial} from "./localSixLayers.js";
import {validateCoverage} from "./contract.js";

const tasks=["sentiment","intent"], opts={localOnly:true};
const rows=result=>result.items.map(r=>[r.itemText,r.label,r.spans[0].start,r.spans[0].end]);
function assertPartition(task,text,out) {
 const chars=Array.from(text);
 const spans=[...out.items.map(i=>{
    assert.equal(i.spans.length,1);
    const span=i.spans[0];assert.equal(span.surfaceText,i.itemText);
    assert.equal(i.itemText,chars.slice(span.start,span.end).join(""));
    assert.match(i.itemId,/^[0-9a-f-]{36}$/);
    return {start:span.start,end:span.end};
 }),...out.missing].sort((a,b)=>a.start-b.start);
 assert.deepEqual(spans,sourceSentenceRanges(text).map(({start,end})=>({start,end})));
 if(out.missing.length) assert.throws(()=>validateCoverage(task,out.items,text),{code:"incompleteLayer"});
}
test("resolves before and after an actual undecided sentence, without a fallback label",()=>{
 const text="  🔥我很喜欢。\r\n体感有点玄。\n  我很喜欢。";
 for(const task of tasks){
   assert.throws(()=>localSixItems(task,text,opts),{code:"localNoEvidence"});
   const out=localSpeechPartial(task,text,opts), l=task==="intent"?"INFORM":"POSITIVE";
   assert.deepEqual(rows(out),[["🔥我很喜欢。",l,2,8],["我很喜欢。",l,19,24]]);
   assert.deepEqual(out.missing,[{start:10,end:16}]);assertPartition(task,text,out);
 }
});
test("repeated literal, repeated sentence, embedded suffix and a non-BMP codepoint bind exactly",()=>{
 const text="🍵 我很喜欢。 我很喜欢。体感有点玄。 我很喜欢。";
 const source=sourceSentenceRanges(text);
 assert.deepEqual(sourceSentences(text).map(x=>x.occurrence),[0,1,0,2]);
 for(const task of tasks){
   const result=localSpeechPartial(task,text,opts);
   assertPartition(task,text,result);
   assert.deepEqual(result.items.slice(1).map(i=>i.spans[0].start),[source[1].start,source[3].start]);
 }
});
test("quoted continuations and local scope vetoes cannot be recovered merely as free-standing sentences",()=>{
 const text="我很满意。客服说：“还有。请把清单发给我。我很喜欢。”我很失望。";
 for(const task of tasks){
   const result=localSpeechPartial(task,text,opts);
   assert.deepEqual(result.items.map(x=>x.itemText),["我很满意。","我很失望。"]);
   assert.equal(result.missing.length,3);assertPartition(task,text,result);
 }
 const claim="这家公司宣称产品非常好。";
 const out=localSpeechPartial("sentiment",claim+"我很喜欢。",{...opts,opinions:new Map([[claim,"POSITIVE"]])});
 assert.deepEqual(out.items.map(x=>x.itemText),["我很喜欢。"]);assert.equal(out.missing.length,1);
});
test("retain document-dependent continuing petition evidence; never synthesize OTHER for a gap",()=>{
 const text="原告向法院提出诉讼请求：判令支付货款。二、承担诉讼费用。体感有点玄。";
 const out=localSpeechPartial("intent",text,opts);
 assert.deepEqual(out.items.map(x=>x.label),["REQUEST","REQUEST"]);assert.equal(out.missing.length,1);
 assertPartition("intent",text,out);
 assert.deepEqual(localSpeechPartial("intent","二、承担诉讼费用。",opts).items,[]);
});
test("known completion is unchanged, wholly unresolved stays empty, malformed inputs fail closed",()=>{
 for(const task of tasks){
  const text="林澄将门禁卡送给张森。订单已经提交。";
  const full=localSixItems(task,text,opts),out=localSpeechPartial(task,text,opts);
  assert.deepEqual(rows(out),rows({items:full}));assert.deepEqual(out.missing,[]);
  for(const text of ["体感有点玄。喔。","如果明天下雨呢。"]){
   const result=localSpeechPartial(task,text,opts);assert.deepEqual(result.items,[]);assertPartition(task,text,result);
  }
  assert.throws(()=>localSpeechPartial(task,"\uD800",opts),{code:"invalidText"});
 }
 assert.throws(()=>localSpeechPartial("ner","内容。",opts),{code:"localTaskUnsupported"});
});
test("long repeated document is partitioned by a single source walk without truncating late candidates",()=>{
 const n=1000,text=("订单已经提交。体感有点玄。").repeat(n);
 for(const task of tasks){
  const out=localSpeechPartial(task,text,opts);assert.equal(out.items.length,n);assert.equal(out.missing.length,n);
  assert.equal(out.missing.at(-1).end,Array.from(text).length);assertPartition(task,text,out);
 }
});
