import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";
const req=(mode="hybrid")=>({requestId:randomUUID(),revisionId:"synthetic",text:"李青寄信。",tasks:["ner","keywords","pos","paragraphs","semantic"],mode});
const evidence={engine:"hanlp-portable-1.8.6",tokens:[["李青","nr"],["寄","v"],["信","n"],["。","w"]],keywords:["寄信"],rows:[[0,2,"PERSON"]],stages:{rows:"ready",tokens:"ready",keywords:"ready"}};
const config=()=>({id:"fixture",model:randomUUID(),apiKey:"fixture",baseUrl:"https://example.org/v1",timeoutSeconds:10});
const fault=code=>Object.assign(new Error("fixture cache fault"),{code});
for(const code of ["cacheBusy","EACCES"]){test(`hybrid ${code}: locked/failed cache never triggers duplicate provider call or discards independent layers`,async()=>{
 const r=req(),out=await annotate(r,config(),{mode:r.mode,localNlp:evidence,cacheLocker:async()=>{throw fault(code)},providerCall:assert.fail});
 validateResponse(r,out);assert.equal(out.execution.networkCalls,0);assert.equal(out.execution.cacheUnavailableChunks,1);
 for(const task of ["ner","keywords","segmentation","pos","paragraphs"])assert.equal(out.layers[task].status,"success",task);
 assert.equal(out.layers.semantic.status,"failed");
});}
 test("unknown faults stay explicit; pure model contract unchanged",async()=>{
 const r=req("model");await assert.rejects(annotate(r,config(),{mode:r.mode,cacheLocker:async()=>{throw fault("cacheBusy")},providerCall:assert.fail}),{code:"cacheBusy"});
 const h=req();await assert.rejects(annotate(h,config(),{mode:h.mode,cacheLocker:async()=>{throw fault("unexpected")},providerCall:assert.fail}),{code:"unexpected"});
 });
 test("hybrid cache release failure cannot discard an already grounded result",async()=>{
 const r={...req(),tasks:["ner","paragraphs"]},out=await annotate(r,config(),{mode:r.mode,localNlp:evidence,cacheLocker:async()=>async()=>{throw fault("EACCES")},
 providerCall:async()=>({payload:{ner:[["李青","PERSON",0,0]]},log:{}})});
 validateResponse(r,out);assert.equal(out.status,"success");assert.equal(out.execution.networkCalls,1);assert.equal(out.execution.cacheWriteFailures,1);assert.equal(out.layers.ner.result.items[0].itemText,"李青");
 });
