import test from "node:test";
import assert from "node:assert/strict";
import { annotate } from "./agent.js";
import { validateResponse } from "./contract.js";
const text="李青寄信。";
const config={id:"fixture",apiKey:"not-a-key",model:"fixture",baseUrl:"https://example.org/v1",timeoutSeconds:10};
const localNlp={engine:"hanlp-portable-1.8.6",tokens:[["李青","nr"],["寄","v"],["信","n"],["。","w"]],keywords:["寄信"],rows:[[0,2,"PERSON"]]};
const fault=()=>{throw Object.assign(new Error("simulated"),{code:"providerUnavailable"});};
const request=(tasks,mode="hybrid")=>({requestId:"hybrid-fixture",revisionId:"v",text,tasks,mode});
const invoke=async(tasks,providerCall,options={})=>{
  const req=request(tasks,options.mode);
  const out=await annotate(req,config,{mode:req.mode,useCache:false,localNlp,providerCall,...options});
  validateResponse(req,out);return out;
};
test("hybrid outage preserves four validated local layers but not unsupported layers",async()=>{
 const v=await invoke(["pos","keywords","ner","paragraphs","semantic"],fault);
 assert.equal(v.execution.networkCalls,1);
 assert.deepEqual(new Set(v.execution.localFallbackLayers),new Set(["segmentation","pos","keywords","ner"]));
 assert.equal(v.layers.semantic.status,"failed");
 assert.equal(v.layers.paragraphs.status,"success");
 assert.deepEqual(v.layers.ner.result.items.map(x=>x.itemText),["李青"]);
 assert.deepEqual(v.layers.keywords.result.items.map(x=>x.itemText),["寄信"]);
 assert.equal(v.layers.pos.result.dependencyResultId,v.layers.segmentation.result.resultId);
 assert.equal(v.layers.keywords.attempts.at(-1).provider,"local");
});
test("isolated model or missing local evidence never converts failure to success",async()=>{
 const a=await invoke(["keywords"],fault,{mode:"model"});
 const b=await invoke(["keywords"],fault,{localNlp:{...localNlp,keywords:[]}});
 assert.equal(a.layers.keywords.status,"failed");
 assert.equal(b.layers.keywords.status,"failed");
});
test("valid model keywords and compatible POS pair are unchanged",async()=>{
 const v=await invoke(["pos","keywords"],()=>({log:{},payload:{
   segmentation:["李青","寄信","。"],posLabels:["PROPN","VERB","PUNCT"],keywords:["信"],
 }}));
 assert.equal(v.execution.localFallbackLayers,undefined);
 assert.deepEqual(v.layers.segmentation.result.items.map(x=>x.itemText),["李青","寄信","。"]);
 assert.equal(v.layers.keywords.result.items[0].itemText,"信");
});
test("invalid new POS uses one compatible local pair without discarding good model keywords",async()=>{
 const v=await invoke(["pos","keywords"],()=>({log:{},payload:{
   segmentation:["李青","寄信","。"],posLabels:["PROPN"],keywords:["信"],
 }}));
 assert.deepEqual(v.execution.localFallbackLayers,["segmentation","pos"]);
 assert.deepEqual(v.layers.segmentation.result.items.map(x=>x.itemText),["李青","寄","信","。"]);
 assert.equal(v.layers.keywords.result.items[0].itemText,"信");
});
test("saved segmentation is not rewritten to make a local POS fallback fit",async()=>{
 const first=await invoke(["pos"],()=>({log:{},payload:{segmentation:["李青","寄信","。"]}}),{localNlp:null});
 assert.equal(first.layers.segmentation.status,"success");
 const second=await invoke(["pos"],fault,{previousResponse:first});
 assert.equal(second.layers.pos.status,"failed");
 assert.deepEqual(second.layers.segmentation,first.layers.segmentation);
});
test("keyword ranking is deferred to a failed hybrid keyword layer and retains classic fallback when unavailable",async()=>{
 let calls=0;
 const rank=async()=>{calls++;return {...localNlp,keywords:["李青"]};};
 const down=await invoke(["keywords"],fault,{prepareKeywordFallback:rank});
 assert.equal(calls,1);
 assert.equal(down.layers.keywords.result.items[0].itemText,"李青");
 const up=await invoke(["keywords"],()=>({log:{},payload:{keywords:["信"]}}),{prepareKeywordFallback:rank});
 assert.equal(up.layers.keywords.result.items[0].itemText,"信");
 const model=await invoke(["keywords"],fault,{mode:"model",prepareKeywordFallback:rank});
 assert.equal(model.layers.keywords.status,"failed");
 assert.equal(calls,1);
 const broken=await invoke(["keywords"],fault,{prepareKeywordFallback:async()=>{throw new Error("ranker down");}});
 assert.equal(broken.layers.keywords.result.items[0].itemText,"寄信");
});

const longText="🌿林澈读书。"+ "记录正在整理。".repeat(30)+"顾芯寄信。";
const localRows={...localNlp,rows:[[1,3,"PERSON"],[Array.from(longText).length-5,Array.from(longText).length-3,"PERSON"]]};
const remoteDown=()=>{throw Object.assign(new Error("simulated"),{code:"providerRateLimited"});};
async function longCase(kind){
 const req={requestId:"multichunk-hybrid",revisionId:"v",text:longText,mode:"hybrid",tasks:["ner","keywords","paragraphs"]};
 const out=await annotate(req,{...config,maxOutputTokens:2048},{mode:"hybrid",useCache:false,localNlp:localRows,
  providerCall:async(_,fragment)=>{
   if(kind==="invalid" && fragment.includes("林澈")) return fault();
   if(kind!=="invalid" && fragment.includes("顾芯")) return remoteDown();
   let ner=[];
   if(fragment.includes("林澈")){
     if(kind==="usable") ner=[["林澈","PERSON",0,0]];
   }
   if(kind==="invalid" && fragment.includes("顾芯")) ner=[["虚构","PERSON",0,0]];
   return {log:{},payload:{ner,keywords:["记录"]}};
  }});
 validateResponse(req,out);
 assert.ok(out.execution.chunks>=3);
 return out;
}

test("long document: a rate-limited chunk can use local NER when successful chunks contained no model entities",async()=>{
 const r=await longCase("empty");
 assert.equal(r.layers.ner.status,"success");
 assert.deepEqual(r.layers.ner.result.items.map(x=>x.itemText),["林澈","顾芯"]);
 assert.equal(r.layers.paragraphs.status,"success");
});
test("long document: rate-limiting does not replace verified model entities or mask failed grounding",async()=>{
 const useful=await longCase("usable");
 assert.equal(useful.layers.ner.status,"failed");
 assert.deepEqual(useful.entityReview.rows.map(x=>x.itemText),["林澈"]);
 const invalid=await longCase("invalid");
 assert.equal(invalid.layers.ner.status,"failed");
 assert.ok(invalid.layers.ner.error.issues);
});

test("hybrid NER can keep the exact local layer on first run when the provider has only unsupported labels",async()=>{
 const failedLabels=()=>({log:{},payload:{ner:[["李青","UNSUPPORTED",0,0]]}});
 const baseline=await invoke(["ner"],fault,{mode:"local"});
 const hybrid=await invoke(["ner"],failedLabels);
 assert.equal(hybrid.layers.ner.status,"success");
 assert.deepEqual(hybrid.execution.localFallbackLayers,["ner"]);
 assert.deepEqual(hybrid.layers.ner.result.items.map(({itemText,spans,label})=>({itemText,spans,label})),
   baseline.layers.ner.result.items.map(({itemText,spans,label})=>({itemText,spans,label})));
 assert.equal(hybrid.execution.networkCalls,1);
 assert.equal(hybrid.layers.ner.attempts.at(-1).provider,"local");
 const modelOnly=await invoke(["ner"],failedLabels,{mode:"model"});
 assert.equal(modelOnly.layers.ner.status,"failed");
});

test("hybrid NER keeps grounded partial model rows and never masks source failures",async()=>{
 const partial=await invoke(["ner"],()=>({log:{},payload:{ner:[["李青","PERSON",0,0],["信","WRONG_CLS",0,0]]}}));
 assert.equal(partial.layers.ner.status,"failed");
 assert.equal(partial.entityReview.rows[0].itemText,"李青");
 const mixed=await invoke(["ner"],()=>({log:{},payload:{ner:[["李青","UNSUPPORTED",0,0],["不存在","PERSON",0,0]]}}));
 assert.equal(mixed.layers.ner.status,"failed");
 assert.equal(mixed.execution.localFallbackLayers,undefined);
});

test("local hint suppressed by the pure-local layer is not sufficient to claim first-run recovery",async()=>{
 const req={...request(["ner"]),text:"李青介绍汉族习俗。"};
 const local={...localNlp,rows:[[0,2,"PERSON"],[4,6,"LOCATION"]]};
 const bad=await annotate(req,config,{localNlp:local,useCache:false,providerCall:async()=>({
   payload:{ner:[["汉族","UNSUPPORTED",0,0]]},log:{}
 })});
 validateResponse(req,bad);
 assert.equal(bad.layers.ner.status,"failed");
 assert.equal(bad.layers.ner.error.code,"invalidLabel");
 assert.equal(bad.execution.localFallbackLayers,undefined);
});

test("label-only fallback can cover both distant chunks, but never replaces one accepted model row",async()=>{
 const req={requestId:"ner-exact-wide",revisionId:"v",text:longText,mode:"hybrid",tasks:["ner"]};
 const run=async keep=>annotate(req,{...config,maxOutputTokens:2048},{mode:"hybrid",useCache:false,localNlp:localRows,
   providerCall:async(_,fragment)=>({payload:{ner:fragment.includes("林澈")
     ? [["林澈",keep?"PERSON":"UNSUPPORTED",0,0]]
     : fragment.includes("顾芯")
       ? [["顾芯","UNSUPPORTED",fragment.slice(0,fragment.indexOf("顾芯")).split("。").length-1,0]]
       : []},log:{}})});
 const full=await run(false);
 validateResponse(req,full);
 assert.ok(full.execution.chunks>=3);
 assert.deepEqual(full.layers.ner.result.items.map(x=>x.itemText),["林澈","顾芯"]);
 assert.deepEqual(full.execution.localFallbackLayers,["ner"]);
 const partial=await run(true);
 validateResponse(req,partial);
 assert.equal(partial.layers.ner.status,"failed");
 assert.deepEqual(partial.entityReview.rows.map(x=>x.itemText),["林澈"]);
 assert.equal(partial.execution.localFallbackLayers,undefined);
});

test("hybrid empty or missing NER restores exact repeated local spans without inventing remote rows",async()=>{
 const source="🎓北京大学举办讲座。\r\n北京大学发布通知。";
 const req={...request(["ner"]),text:source};
 const evidence={...localNlp,rows:[[1,5,"ORGANIZATION"],[12,16,"ORGANIZATION"]]};
 for(const payload of [{ner:[]},{}]){
   const out=await annotate(req,config,{localNlp:evidence,useCache:false,
     providerCall:async()=>({payload,log:{}})});
   validateResponse(req,out);
   assert.equal(out.layers.ner.status,"success");
   assert.deepEqual(out.layers.ner.result.items.map(i=>[i.label,i.spans[0].start,i.spans[0].end]),
     [["ORGANIZATION",1,5],["ORGANIZATION",12,16]]);
   assert.deepEqual(out.execution.localFallbackLayers,["ner"]);
   assert.deepEqual(out.execution.localFallbackReasons,{ner:Object.hasOwn(payload,"ner")?"emptyLayer":"missingLayer"});
   assert.equal(out.layers.ner.attempts.at(-1).provider,"local");
 }
});

test("hybrid absence recovery preserves real model rows, exclusions and model-only isolation",async()=>{
 const reply=ner=>()=>({payload:{ner},log:{}});
 const ok=await invoke(["ner"],reply([["信","ORGANIZATION",0,0]]));
 assert.equal(ok.layers.ner.result.items[0].itemText,"信");
 const pure=await invoke(["ner"],reply([]),{mode:"model"});
 assert.deepEqual(pure.layers.ner.result.items,[]);
 const none=await invoke(["ner"],reply([]),{localNlp:{...localNlp,rows:[]}});
 assert.deepEqual(none.layers.ner.result.items,[]);
 for (const untouched of [ok,pure,none]) {
   assert.equal(untouched.execution.localFallbackLayers,undefined);
   assert.equal(untouched.execution.localFallbackReasons,undefined);
 }
 const bad=await invoke(["ner"],reply([["虚构","PERSON",0,0]]));
 assert.equal(bad.layers.ner.status,"failed");
});
