import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";
import {directAnnotation} from "./directAnnotation.js";

const request = (text,tasks,mode="local") => ({requestId:"q",revisionId:"r",text,tasks,mode});
const config = {id:"fixture",model:"fixture",apiKey:"offline",baseUrl:"https://fixture.invalid/v1",timeoutSeconds:10};

test("Web local processing retains exact sentence evidence, without transient failure or review",()=>{
  const q=request("🔥订单已经提交。\r\n体感有点玄。",["sentiment","intent","paragraphs"]);
  const p=spawnSync(process.execPath,["agent/bridge.mjs"],{
    input:JSON.stringify({action:"annotate",request:q,streamProgress:true}),
    env:{...process.env,SMARK_UIE_HINTS:"0",SMARK_DUAL_NLP:"0"},encoding:"utf8"});
  assert.equal(p.status,0,p.stderr);
  const stream=p.stdout.trim().split("\n").map(s=>JSON.parse(s));
  const r=stream.pop();
  assert.equal(r.status,"success");
  assert.equal(r.execution.networkCalls,0);
  assert.equal(r.editableDraft,undefined);
  assert.equal(r.partialSpeechReview,undefined);
  for(const t of ["sentiment","intent"]){
    assert.deepEqual(stream.filter(e=>e.taskType===t && ["failed","success"].includes(e.status)).map(e=>e.status),["success"]);
    assert.deepEqual(r.layers[t].result.items.map(i=>i.itemText),["🔥订单已经提交。"]);
  }
  validateResponse(q,r);
  const invalid=structuredClone(r);
  invalid.layers.intent.result.items[0].spans[0].start++;
  assert.throws(()=>validateResponse(q,invalid));
  const empty=structuredClone(r);
  empty.layers.sentiment.result.items=[];
  assert.throws(()=>validateResponse(q,empty));
});

test("hybrid NER retains only source-backed mentions; no second call or whole-sentence flags",async()=>{
  const q=request("🌿黎亚寄件。卓明回了电话。体感有点玄。",["ner","paragraphs"],"hybrid");
  let calls=0;
  const strict=await annotate(q,config,{mode:"hybrid",useCache:false,providerCall:async()=>{
    calls++;
    return {payload:{ner:[["黎亚","PERSON",0,0],["图灵","PERSON",0,0]]},log:{}};
  }});
  assert.equal(strict.layers.ner.status,"failed");
  const copy=structuredClone(strict);
  const r=directAnnotation(q,strict);
  assert.equal(calls,1);
  assert.equal(r.status,"success");
  assert.deepEqual(strict,copy);
  assert.deepEqual(r.layers.ner.result.items.map(i=>[i.itemText,i.spans[0].start]),[["黎亚",1]]);
  assert.equal(r.editableDraft,undefined);
  assert.equal(r.entityReview,undefined);
  assert.deepEqual(r.layers.paragraphs,strict.layers.paragraphs);
  validateResponse(q,r);
  strict.editableDraft.tasks.ner.items[0].label="WRONG";
  assert.throws(()=>directAnnotation(q,strict));
});

test("sparse semantic recovery and failed-layer retry keep exact old result identities",async()=>{
  const q=request("甲项。乙项。丙项。",["semantic","ner"],"hybrid");
  const strict=await annotate(q,config,{mode:"hybrid",useCache:false,
    providerCall:async()=>({payload:{semanticLabels:{0:"TOPIC",1:"UNKNOWN",2:"CONCLUSION"}},log:{}})});
  const r=directAnnotation(q,strict);
  assert.equal(r.status,"partialFailure");
  assert.equal(r.layers.ner.status,"failed");
  assert.deepEqual(r.layers.semantic.result.items.map(i=>i.itemText),["甲项。","丙项。"]);
  const retry={...q,mode:"model"};
  const next=await annotate(retry,config,{mode:"model",previousMode:"hybrid",previousResponse:r,
    useCache:false,providerCall:async()=>({payload:{ner:[]},log:{}})});
  validateResponse(retry,next);
  assert.deepEqual(next.layers.semantic,r.layers.semantic);
});

test("one invalid model label cannot turn fourteen sentences into pending NER checks",async()=>{
  const text="李娜发言。".repeat(14);
  const q=request(text,["ner"],"hybrid");
  const localNlp={engine:"hanlp-portable-1.8.6",stages:{rows:"ready"},
    rows:Array.from({length:14},(_,i)=>[i*5,i*5+2,"PERSON"])};
  const strict=await annotate(q,config,{mode:"hybrid",localNlp,useCache:false,
    providerCall:async()=>({payload:{ner:[["李娜","BADLABEL",0,0]]},log:{}})});
  const r=directAnnotation(q,strict);
  assert.equal(r.status,"success");
  assert.equal(r.editableDraft,undefined);
  assert.deepEqual(r.layers.ner.result.items.filter(i=>i.label==="PERSON").flatMap(i=>i.spans.map(s=>s.start)),
    localNlp.rows.map(row=>row[0]));
  validateResponse(q,r);
});
