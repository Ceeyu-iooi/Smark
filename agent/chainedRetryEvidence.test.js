import {annotate} from './agent.js'; import {validateResponse} from './contract.js'; import assert from 'node:assert/strict';
const examples=[
 ["🌂乘船渡河。",["🌂","乘船","渡河","。"],["🌂","乘","船","渡河","。"]],
 ["复印车票。",["复印","车票","。"],["复印","车","票","。"]],
 ["甲乙交接；甲乙交接。",["甲乙","交接","；","甲乙","交接","。"],["甲","乙","交接","；","甲","乙","交接","。"]],
 ["布面有水。\r\n布面晒干。",["布面","有水","。","布面","晒干","。"],["布","面","有水","。","布","面","晒干","。"]],
 ["📚录音室开放。",["📚","录音室","开放","。"],["📚","录音","室","开放","。"]],
 ["勿开冷藏柜！",["勿","开","冷藏柜","！"],["勿","开","冷藏","柜","！"]],
 ["月票能换票吗？",["月票","能","换票","吗","？"],["月","票","能","换","票","吗","？"]],
 ["说明书：先断电。",["说明书","：","先","断电","。"],["说明","书","：","先","断电","。"]]
];
const config={id:"fixture",model:"chain",jsonMode:true,baseUrl:"https://fixture.invalid",apiKey:"synthetic",timeoutSeconds:10};
import test from "node:test";
test("chained retries preserve validated results and POS referential integrity through an incompatible local tokenization",async()=>{
for(const [idx,[text,seg,alternate]] of examples.entries()){
 const request={requestId:"holdout"+idx,revisionId:"rev"+idx,text,tasks:["pos","keywords","paragraphs"]}, calls=[];
 const run=async(mode,prev,payload,nlp)=>{const req={...request,mode}; const v=await annotate(req,mode==="local"?null:config,{mode,previousResponse:prev??null,localNlp:nlp??null,useCache:false,providerCall:async(_,__,tasks,ctx)=>{calls.push({tasks,context:ctx.segmentation}); return {payload,log:{}}}}); validateResponse(req,v);return v};
 const keywords=[seg.find(w=>/^\p{Script=Han}{2,}$/u.test(w))];const first=await run("model",null,{segmentation:seg,keywords}); const prior=structuredClone(first);
 assert.deepEqual(["segmentation","pos","keywords","paragraphs"].map(t=>first.layers[t].status),["success","failed","success","success"]);
 const second=await run("local",first,{}, {engine:"hanlp-portable-1.8.6",tokens:alternate.map(w=>[w,"n"]),keywords:[],rows:[]});assert.equal(second.layers.pos.status,"failed");assert.equal(second.layers.pos.error.code,"posDependencyMismatch");assert.equal(second.execution.networkCalls,0);const mid=structuredClone(second);
 const third=await run(idx%2?"model":"hybrid",second,{posLabels:seg.map(w=>/^\p{P}$/u.test(w)?"PUNCT":"NOUN")});assert.equal(third.layers.pos.status,"success");
 assert.deepEqual(first,prior);assert.deepEqual(second,mid);
 for(const t of ["segmentation","keywords","paragraphs"]){assert.deepEqual(first.layers[t],second.layers[t]);assert.deepEqual(second.layers[t],third.layers[t])}
 assert.equal(third.layers.pos.result.dependencyResultId,first.layers.segmentation.result.resultId);
 assert.deepEqual(third.layers.pos.result.items.map(v=>v.tokenItemId),first.layers.segmentation.result.items.map(v=>v.itemId));assert.deepEqual(third.layers.pos.attempts.slice(0,2),second.layers.pos.attempts);assert.deepEqual(second.layers.pos.attempts.slice(0,1),first.layers.pos.attempts);assert.deepEqual(calls.at(-1).tasks,["pos"]);assert.deepEqual(calls.at(-1).context,seg);

}
});
