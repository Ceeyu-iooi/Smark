import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { annotate } from "./agent.js";
import { validateResponse } from "./contract.js";

const text="🌿黎亚寄件。卓明回了电话。";
const request={requestId:"review-1",revisionId:"v",text,tasks:["ner","paragraphs"],mode:"hybrid"};
const config={id:"fixture",baseUrl:"https://example.invalid/v1",apiKey:"fixture",model:"fixture",timeoutSeconds:10};
const localNlp={engine:"hanlp-portable-1.8.6",rows:[[1,3,"PERSON"]]};
const opts={mode:"hybrid",localNlp,useCache:false};
const call=ner=>()=>({payload:{ner},log:{}});
const fault=code=>()=>{throw Object.assign(new Error("fixture"),{code});};
const first=()=>annotate(request,config,{...opts,providerCall:call([["黎亚","PERSON",0,0],["图灵","PERSON",0,0]])});
async function retry(previousResponse,providerCall,req=request,options={}){
  const result=await annotate(req,config,{...opts,previousResponse,providerCall,...options});
  validateResponse(req,result);
  return result;
}

test("unreadable retry keeps revalidated previous candidates as review only",async()=>{
  const prior=await first(), original=structuredClone(prior);
  assert.equal(prior.layers.ner.status,"failed");
  assert.equal(prior.entityReview.rows[0].itemText,"黎亚");
  const out=await retry(prior,fault("invalidJson"));
  assert.deepEqual(prior,original);
  assert.equal(out.layers.ner.status,"failed");
  assert.equal(out.layers.ner.result,null);
  assert.deepEqual(out.entityReview,{...prior.entityReview,retainedFromPreviousAttempt:true});
  assert.deepEqual(out.layers.paragraphs,prior.layers.paragraphs);
  assert.equal(out.execution.networkCalls,1);
  assert.equal(out.execution.repairCalls,0);
  assert.equal(out.execution.localFallbackLayers,undefined);
  // Repeated failed retries keep one copy and the historical marker.
  const again=await retry(out,fault("invalidJson"));
  assert.deepEqual(again.entityReview,out.entityReview);
});

test("success clears previous review and a fresh partial result strictly takes precedence",async()=>{
  const prior=await first();
  const out=await retry(prior,call([["卓明","PERSON",1,0]]));
  assert.equal(out.layers.ner.status,"success");
  assert.equal(out.entityReview,undefined);
  assert.deepEqual(out.layers.paragraphs,prior.layers.paragraphs);

  const partial=await retry(prior,call([["卓明","PERSON",1,0],["虚构","PERSON",1,0]]));
  assert.equal(partial.layers.ner.status,"failed");
  assert.deepEqual(partial.entityReview,{rejected:1,rows:[{itemText:"卓明",label:"PERSON",occurrence:0}]});
  assert.deepEqual(partial.layers.paragraphs,prior.layers.paragraphs);
});

test("a refusal or a different mode cannot replay historical candidates",async()=>{
  const prior=await first();
  const refused=await retry(prior,fault("providerRefusal"));
  assert.equal(refused.layers.ner.error.code,"providerRefusal");
  assert.equal(refused.entityReview,undefined);
  const only=await retry(prior,fault("invalidJson"),{...request,mode:"model"},{mode:"model"});
  assert.equal(only.entityReview,undefined);
});

test("a different revision or text, or an invalid prior candidate cannot be replayed",async()=>{
  const prior=await first();
  const noCall=()=>assert.fail("invalid previous response must not call provider");
  for(const req of [{...request,revisionId:"new"}, {...request,text:text.replace("寄件","写信")}])
    await assert.rejects(retry(prior,noCall,req),{code:"incompatibleRetry"});
  const tampered=structuredClone(prior);
  tampered.entityReview.rows[0].occurrence=999;
  await assert.rejects(retry(tampered,noCall));
});

test("bridge still requires explicit remote consent to retry before using any old review",async()=>{
  const prior=await first();
  const child=spawnSync(process.execPath,["agent/bridge.mjs"],{encoding:"utf8",input: JSON.stringify({
    action:"annotate",request,previousResponse:prior,providerConfig:config,remoteConsent:false,
  })});
  assert.equal(child.status,2);
  const response=JSON.parse(child.stdout);
  assert.equal(response.error.code,"remoteConsentRequired");
  assert.equal(response.entityReview,undefined);
});
