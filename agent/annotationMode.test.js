import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";

import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";

const text="李青寄信。";
const local={engine:"hanlp-portable-1.8.6",tokens:[["李青","nr"],["寄","v"],["信","n"],["。","w"]],keywords:["寄信"],rows:[[0,2,"PERSON"]]};
const config={id:"fixture",apiKey:"not-a-key",model:"fixture",baseUrl:"https://example.org/v1",timeoutSeconds:10};
const req=(tasks,mode)=>({requestId:"mode-fixture",revisionId:"mode-test",text,tasks,mode});

test("bridge local mode runs without provider credentials or consent",()=>{
  const request=req(["keywords","pos","ner","paragraphs"],"local");
  const p=spawnSync(process.execPath,["agent/bridge.mjs"],{encoding:"utf8",input:JSON.stringify({
    action:"annotate",remoteConsent:false,request,localNlp:local,providerConfig:{baseUrl:"never-read"},
  })});
  assert.equal(p.status,0,p.stdout+p.stderr);
  const v=JSON.parse(p.stdout);
  validateResponse(request,v);
  assert.equal(v.status,"success");
  assert.equal(v.execution.networkCalls,0);
  assert.equal(v.execution.mode,"local");
  assert.deepEqual(v.layers.pos.result.items.map(x=>x.label),["PROPN","VERB","NOUN","PUNCT"]);
  assert.deepEqual(v.layers.ner.result.items.map(x=>x.itemText),["李青"]);
  assert.deepEqual(v.layers.keywords.result.items.map(x=>x.itemText),["寄信"]);
});
test("local missing layers fail non-silently and do not call provider",async()=>{
  const request=req(["semantic","ner","paragraphs"],"local");
  const v=await annotate(request,null,{mode:"local",providerCall:()=>assert.fail("remote forbidden")});
  validateResponse(request,v);
  assert.equal(v.layers.semantic.error.code,"localNoEvidence");
  assert.equal(v.layers.ner.error.code,"localNlpUnavailable");
  assert.equal(v.layers.paragraphs.status,"success");
});
test("hybrid sends NLP candidates but model-only does not, even if supplied",async()=>{
  const hints=[];
  for(const mode of ["hybrid","model"]){
    const request=req(["ner"],mode);
    const v=await annotate(request,config,{mode,useCache:false,localNlp:local,providerCall:async(c,t,tasks,ctx)=>{
      hints.push(ctx.mentions);return {payload:{ner:[]},log:{}};
    }});
    validateResponse(request,v);
    assert.equal(v.execution.networkCalls,1);
    if(mode==="model")assert.equal(v.layers.ner.result.items.length,0);
  }
  assert.equal(hints[0][0][0],"李青");
  assert.equal(hints[1],undefined);
});
test("nonlocal annotating requires consent at Node bridge",()=>{
  for(const mode of ["hybrid","model"]){
    const p=spawnSync(process.execPath,["agent/bridge.mjs"],{encoding:"utf8",input:JSON.stringify({
      action:"annotate",remoteConsent:false,request:req(["ner"],mode),providerConfig:config,
    })});
    assert.equal(p.status,2);
    assert.equal(JSON.parse(p.stdout).error.code,"remoteConsentRequired");
  }
});

test("long pure-local keyword output is grounded and ranked before the 10-item cap",async()=>{
  const ranked=["天线","传感器","实验","信道","数据","功率","带宽","噪声","频谱","模型","算法","滤波器","放大器","电路","电压"];
  const request={...req(["keywords"],"local"),text:ranked.join("、")+"。天线。"};
  const nlp={...local,keywords:["无关词","天线","天线",...ranked.slice(1)]};
  const result=await annotate(request,null,{mode:"local",localNlp:nlp,providerCall:()=>assert.fail("remote forbidden")});
  validateResponse(request,result);
  assert.equal(result.layers.keywords.status,"success");
  assert.deepEqual(result.layers.keywords.result.items.map(x=>x.itemText),ranked.slice(0,10));
  assert.equal(result.layers.keywords.result.items[0].spans.length,2);
  assert.equal(result.execution.networkCalls,0);
});

test("local POS treats 汉族 as one noun and does not label the noun or either character as a place",async()=>{
  const text="🌿汉族居民住在北京。";
  const request={...req(["ner","pos"],"local"),text};
  const nlp={...local,
    tokens:[["🌿","x"],["汉","ns"],["族","ns"],["居民","n"],["住","v"],["在","p"],["北京","ns"],["。","w"]],
    rows:[[1,2,"LOCATION"],[2,3,"LOCATION"],[1,3,"LOCATION"],[7,9,"LOCATION"]],
  };
  const result=await annotate(request,null,{mode:"local",localNlp:nlp,providerCall:()=>assert.fail("remote forbidden")});
  validateResponse(request,result);
  assert.deepEqual(result.layers.segmentation.result.items.slice(0,3).map(x=>x.itemText),["🌿","汉族","居民"]);
  assert.equal(result.layers.pos.result.items[1].label,"NOUN");
  assert.deepEqual(result.layers.ner.result.items.map(x=>x.itemText),["汉族","北京"]);
  assert.equal(result.execution.networkCalls,0);
});

test("local vocabulary does not modify 武汉族谱 or remove a longer place with 汉族 in its name",async()=>{
  const text="武汉族谱。石桥汉族乡。汉 族。";
  const request={...req(["pos","ner"],"local"),text};
  const nlp={...local,tokens:[["武汉","ns"],["族谱","n"],["。","w"],["石桥","ns"],["汉族","ns"],["乡","n"],["。","w"],["汉","n"],["族","n"],["。","w"]],rows:[[0,2,"LOCATION"],[5,10,"LOCATION"]]};
  const result=await annotate(request,null,{mode:"local",localNlp:nlp});
  validateResponse(request,result);
  assert.deepEqual(result.layers.segmentation.result.items.map(x=>x.itemText),["武汉","族谱","。","石桥","汉族","乡","。","汉","族","。"]);
  assert.equal(result.layers.pos.result.items[4].label,"NOUN");
  assert.deepEqual(result.layers.ner.result.items.map(x=>x.itemText),["武汉","石桥汉族乡"]);
});

test("linked retry routes 3x3: only failed layers run, successful receipts and attempts stay intact", async () => {
  for (const from of ["local","hybrid","model"]) {
    const request=req(["ner","paragraphs"],from);
    const first=await annotate(request,from==="local"?null:config,{
      mode:from,useCache:false,
      providerCall:async()=>{throw Object.assign(new Error("synthetic fixture"),{code:"providerUnavailable"});},
    });
    validateResponse(request,first);
    assert.equal(first.layers.ner.status,"failed");
    assert.equal(first.layers.paragraphs.status,"success");
    const frozen=structuredClone(first);
    for (const to of ["local","hybrid","model"]) {
      const nextRequest={...request,mode:to}, sent=[];
      const next=await annotate(nextRequest,to==="local"?null:config,{
        mode:to,previousResponse:first,useCache:false,localNlp:local,
        providerCall:async(_config,_text,tasks,context)=>{
          sent.push({tasks:[...tasks],mentions:context.mentions});
          return {payload:{ner:[["李青","PERSON",0]]},log:{}};
        },
      });
      validateResponse(nextRequest,next);
      assert.equal(next.execution.mode,to);
      assert.equal(next.layers.ner.status,"success");
      assert.equal(next.layers.ner.result.items[0].itemText,"李青");
      assert.deepEqual(next.layers.ner.attempts.slice(0,-1),first.layers.ner.attempts);
      assert.deepEqual(next.layers.paragraphs,first.layers.paragraphs);
      assert.deepEqual(first,frozen);
      assert.deepEqual(sent.map(x=>x.tasks),to==="local"?[]:[["ner"]]);
      if(to==="model") assert.equal(sent[0].mentions,undefined);
      if(to==="hybrid") assert.equal(sent[0].mentions[0][0],"李青");
    }
  }
});
