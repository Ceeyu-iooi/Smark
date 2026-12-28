import test, {after} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID,createHash} from "node:crypto";
process.env.SEMANOTE_RUNTIME_ROOT=await mkdtemp(join(tmpdir(),"smark-isolated-proofread-"));
after(()=>rm(process.env.SEMANOTE_RUNTIME_ROOT,{recursive:true,force:true}));
const {annotate}=await import("./agent.js");
const {buildRequest,cacheIdentity}=await import("./provider.js");
const {validateResponse,taskTypes}=await import("./contract.js");
const cfg={id:"aliyun",model:"deepseek-v4.1-flash",apiKey:"offline-fake",baseUrl:"https://dashscope.aliyuncs.com/compatible-mode/v1",timeoutSeconds:30};
const digest=v=>createHash("sha256").update(v).digest("hex");
test("isolated QA prompt matches frozen tested guide, system is stable, candidate/stable caches are disjoint",()=>{
  const text="正文。", wire=(ts,ctx)=>buildRequest(cfg,text,ts,ctx).messages;
  const a=wire(["errors"],{}),b=wire(["errors"],{isolatedProofread:true});
  assert.deepEqual(a[0],b[0]); assert.deepEqual(JSON.parse(a[1].content),{text,tasks:["errors"]});
  const payload=JSON.parse(b[1].content);assert.deepEqual(Object.keys(payload),["text","proofreadCheck","tasks"]);
  assert.equal(digest(payload.proofreadCheck+"\n"),"0a3660c57ff94cda2978fe2f04a3845646cfcefdb10ff4d755a562c46d89afd5");
  for(const t of [["errors","sentiment"],["sentiment"],["keywords"]])assert.deepEqual(wire(t,{}),wire(t,{isolatedProofread:true}));
  assert.equal(cacheIdentity(cfg,text),cacheIdentity(cfg,text,false));assert.notEqual(cacheIdentity(cfg,text),cacheIdentity(cfg,text,true));
});
for(const mode of ["model","hybrid"])test(mode+": uncached single errors and singleton retry isolated; all-layer and mixed cached wire unchanged",async()=>{
  const text=mode==="model"?"山谷风铃轻轻作响。":"海边风铃轻轻作响。";
  let captured=[];
  const run=async(tasks,cache,previousResponse=null,allowFailure=false)=>{
    const req={requestId:previousResponse?.requestId||randomUUID(),revisionId:previousResponse?.revisionId||randomUUID(),mode,text,tasks};
    const result=await annotate(req,cfg,{mode,useCache:cache,previousResponse,providerCall:async(c,t,ts,ctx)=>{
      const payload=JSON.parse(buildRequest(c,t,ts,ctx).messages[1].content);captured.push(payload);
      return {payload:{keywords:["风铃"],errors:allowFailure?'invalid':[]},log:{}};
    }});
    validateResponse(req,result);return result;
  };
  const joint=await run(["errors","keywords"],true);
  assert.equal(joint.layers.errors.status,"success");assert.equal(captured.length,1);assert.equal(captured[0].proofreadCheck,undefined);
  await run(["errors"],true);assert.equal(captured.length,2);assert.equal(typeof captured[1].proofreadCheck,"string");
  await run(["errors"],true);await run(["errors","keywords"],true);assert.equal(captured.length,2);
  captured=[];await run(taskTypes,false);assert.equal(captured.length,1);assert.equal(captured[0].proofreadCheck,undefined);
  captured=[];const bad=await run(["keywords","errors"],false,null,true);assert.equal(bad.layers.keywords.status,"success");assert.equal(bad.layers.errors.status,"failed");
  const retried=await run(["keywords","errors"],false,bad);assert.equal(retried.layers.errors.status,"success");assert.deepEqual(retried.layers.keywords,bad.layers.keywords);assert.equal(captured.length,2);assert.equal(typeof captured[1].proofreadCheck,"string");
});
test("all other models, endpoints, providers and disabled JSON take the unchanged request and cache route",async()=>{
 const req={requestId:"allowlist",revisionId:"r",text:"窗外是山谷。",tasks:["errors"],mode:"model"};
 for(const overrides of [{id:"other"},{model:"different"},{model:"deepseek-v4.1-flash-1228"},{baseUrl:"https://example.invalid/v1"},{jsonMode:false}]){
  let count=0;const unchanged={...cfg,...overrides};
  const out=await annotate(req,unchanged,{mode:"model",useCache:false,providerCall:async(c,t,ts,ctx)=>{
   count++;assert.equal(ctx.isolatedProofread,undefined);
   assert.deepEqual(buildRequest(c,t,ts,ctx),buildRequest(c,t,ts,{}));return{payload:{errors:[]},log:{}};
  }});validateResponse(req,out);assert.equal(count,1);
 }
});
test("local mode annotates without calling any model, with or without a second layer",async()=>{
 for(const tasks of [["errors"],["keywords","errors"]]){const req={requestId:randomUUID(),revisionId:"loc",text:"沿岸风铃在响。",tasks,mode:"local"};let calls=0;const o=await annotate(req,null,{mode:"local",useCache:false,providerCall:()=>{calls++;throw Error("unexpected transport");}});validateResponse(req,o);assert.equal(calls,0);}
});
