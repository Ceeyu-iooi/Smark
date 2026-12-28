import test from "node:test";
import assert from "node:assert/strict";
import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";
import {buildRequest} from "./provider.js";

const text="材料已经收到。调研记录完成。风味似有异意。数据准备就绪。";
const config={id:"fixture",model:"fixture",apiKey:"fixture",baseUrl:"https://example.invalid/v1",timeoutSeconds:10};
const req=(mode="hybrid",tasks=["ner","intent","sentiment","paragraphs"])=>({text,mode,tasks,requestId:"s-1",revisionId:"s-r1",autoRepair:true});
const sparse={ner:[],intentLabels:["INFORM","INFORM",null,"INFORM"],sentimentLabels:["NEUTRAL","NEUTRAL",null,"NEUTRAL"]};
async function invoke(request,payload=sparse,{previousResponse,...opts}={}){
 const sent=[];
 const out=await annotate(request,config,{mode:request.mode,autoRepair:true,
  previousResponse,retryAutoRepair:!!previousResponse,useCache:false,
  providerCall:async(c,source,tasks,context)=>{
   sent.push({tasks:[...tasks],body:buildRequest(c,source,tasks,context)});
   const data=sent.length===1?payload:{ner:[],intentLabels:["INFORM","INFORM","OTHER","INFORM"],sentimentLabels:["NEUTRAL","NEUTRAL","NEUTRAL","NEUTRAL"]};
   return {payload:structuredClone(data),log:{}};
  },...opts});
 validateResponse(request,out);
 return {out,sent};
}

test("one uncertain whole sentence in each head keeps ready candidates and skips the extra hybrid block request",async()=>{
 const {out,sent}=await invoke(req());
 assert.deepEqual(sent.map(x=>x.tasks),[["ner","sentiment","intent"]]);
 assert.equal(out.execution.repairCalls,0);
 assert.deepEqual(out.execution.deferredSpeechRepair,{sentiment:1,intent:1});
 for(const task of ["intent","sentiment"]){
  const review=out.partialSpeechReview.tasks[task];
  assert.equal(out.layers[task].status,"failed");
  assert.ok(review.items.length>=3);assert.ok(review.missing.length<=1);
 }
 assert.equal(out.layers.ner.status,"success");
});

test("an actually missing peer keeps its repair opportunity and successful layers are not resent",async()=>{
 const {ner,...payload}=sparse;
 const {out,sent}=await invoke(req("hybrid",["ner","intent","sentiment","keywords"]),{...payload,keywords:["材料"]});
 assert.deepEqual(sent.map(x=>x.tasks),[["keywords","ner","sentiment","intent"],["ner"]]);
 assert.equal(out.execution.repairCalls,1);
 assert.equal(out.layers.ner.status,"success");
 assert.equal(out.layers.keywords.status,"success");
});

test("focused selection and pure model continue the authorized repair",async()=>{
 for(const request of [req("model"),req("hybrid",["sentiment","intent"])]) {
  const {out,sent}=await invoke(request);
  assert.equal(sent.length,2);
  assert.deepEqual(sent[1].tasks,["sentiment","intent"]);
  assert.equal(out.execution.deferredSpeechRepair,undefined);
 }
});

test("more than one unknown, unalignable anonymous arrays, and one-candidate cases remain eligible for repair",async()=>{
 for(const intentLabels of [["INFORM",null,null,"INFORM"],["INFORM","OTHER"],[null,"INFORM",null,null]]){
  const {out,sent}=await invoke(req(),{...sparse,intentLabels,sentimentLabels:["NEUTRAL","NEUTRAL","NEUTRAL","NEUTRAL"]});
  assert.equal(sent.length,2);assert.deepEqual(sent[1].tasks,["intent"]);
  assert.equal(out.execution.deferredSpeechRepair,undefined);
 }
});

test("an explicit retry of the failed layers keeps its authorized repair and immutable peers",async()=>{
 const request=req(),first=await invoke(request);
 const {out,sent}=await invoke(request,sparse,{previousResponse:first.out});
 assert.deepEqual(sent.map(x=>x.tasks),[["sentiment","intent"],["sentiment","intent"]]);
 assert.equal(out.execution.deferredSpeechRepair,undefined);
 assert.deepEqual(out.layers.ner,first.out.layers.ner);
 assert.deepEqual(out.layers.paragraphs,first.out.layers.paragraphs);
});

test("local/model disagreement must not reduce the repair opportunity",async()=>{
 const request={...req(),text:"请打开柜门。调研记录完成。风味似有异意。数据准备就绪。"};
 const {out,sent}=await invoke(request,sparse);
 assert.equal(sent.length,2);
 assert.deepEqual(sent[1].tasks,["intent"]);
 assert.equal(out.execution.deferredSpeechRepair?.intent,undefined);
});
