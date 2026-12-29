import test from "node:test";
import assert from "node:assert/strict";
import {enrichUieHints} from "./uieHints.js";
import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";

const text="🪴林澄寄信。", positive={start:1,end:3,label:"PERSON",surface:"林澄",engine:"hanlp2",score:null};
const request={mode:"local",requestId:"local-single",revisionId:"r",tasks:["ner","paragraphs"],text};
const receipt=async(input)=>{
  const result=await annotate(request,null,{mode:"local",localNlp:input,providerCall:()=>assert.fail("must stay local")});
  validateResponse(request,result);
  assert.equal(result.execution.networkCalls,0);
  assert.equal(result.layers.paragraphs.status,"success");
  return result.layers.ner;
};
const go=(req,fetcher)=>enrichUieHints(req,null,{dual:true,enabled:true,fetcher});
test("busy local dual service recovers during initial receipt; no user retry or remote call",async()=>{
  let calls=0;
  const info=await go(request,async(url,{headers})=>{
    assert.equal(new URL(url).hostname,"127.0.0.1");
    assert.equal(headers["x-smark-local"],"ner-independent");
    return ++calls===1?new Response(null,{status:503}):Response.json({schema:1,rows:[positive]});
  });
  assert.equal(calls,2); assert.equal(info.uie.state,"ready");
  const layer=await receipt(info);assert.equal(layer.status,"success");
  assert.deepEqual(layer.result.items.map(x=>[x.itemText,x.label,x.spans[0].start]),[["林澄","PERSON",1]]);
});
test("one failed model head retains only real independently grounded evidence",async()=>{
  const info=await go(request,async()=>Response.json({schema:1,rows:[positive],incompleteHeads:["ORGANIZATION"]}));
  assert.deepEqual(info.uie,{state:"partial",rows:[[1,3,"PERSON"]],incompleteHeads:["ORGANIZATION"]});
  const layer=await receipt(info);assert.equal(layer.status,"success");assert.equal(layer.result.items[0].itemText,"林澄");
  for(const rows of [[],[{...positive,start:0}]]){
    const empty=await go(request,async()=>Response.json({schema:1,rows,incompleteHeads:["ORGANIZATION"]}));
    assert.equal((await receipt(empty)).status,"failed");
  }
});
test("invalid partial, untrusted encoding and HTTP 400 not retried; permanent 503 capped",async()=>{
 for(const [reply,callsExpected] of [[()=>Response.json({schema:1,rows:[positive],incompleteHeads:["names"]}),1],
   [()=>new Response(null,{status:400}),1],[()=>Response.json({schema:1,rows:[positive]},{headers:{"content-encoding":"gzip"}}),1],
   [()=>new Response(null,{status:503}),2]]){
   let calls=0;const out=await go(request,async()=>{calls++;return reply()});
   assert.equal(calls,callsExpected);assert.equal(out.uie.state,"unavailable");assert.equal((await receipt(out)).status,"failed");
 }
});
test("no new attempts for hybrid or retained NER; healthy empty remains distinct",async()=>{
 let calls=0; const fail=async(url,{headers})=>{calls++;assert.equal(headers["x-smark-local"],undefined);return new Response(null,{status:503})};
 await go({...request,mode:"hybrid"},fail);assert.equal(calls,1);
 await enrichUieHints(request,null,{enabled:true,dual:true,fetcher:fail,previousResponse:{layers:{ner:{status:"success"}}}});assert.equal(calls,1);
 assert.equal((await receipt(await go(request,async()=>Response.json({schema:1,rows:[]})))).status,"success");
});

test("partial-only anchor removed by last-stage title filter cannot certify a successful empty scan",async()=>{
  const source="片名是“明天”。";
  const q={...request,text:source};
  const row={start:4,end:6,label:"TIME",surface:"明天",engine:"uie-base",score:.98};
  const info=await go(q,async()=>Response.json({schema:1,rows:[row],incompleteHeads:["ORGANIZATION"]}));
  assert.deepEqual(info.uie.rows,[[4,6,"TIME"]]);
  const result=await annotate(q,null,{mode:"local",localNlp:info});validateResponse(q,result);
  assert.equal(result.layers.ner.status,"failed");assert.equal(result.layers.paragraphs.status,"success");
});
