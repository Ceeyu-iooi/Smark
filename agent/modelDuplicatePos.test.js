import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { annotate } from "./agent.js";
import { validateResponse } from "./contract.js";

const pairs = [["🎐","SYM"],["鹭亭","PROPN"],["核对","VERB"],["清单","NOUN"],["，","PUNCT"],
  ["鹭亭","PROPN"],["签收","VERB"],["样品","NOUN"],["。","PUNCT"]];
const text = "🎐鹭亭 核对清单，鹭亭签收样品。";
const config = {id:"fixture",model:"synthetic",apiKey:randomUUID(),baseUrl:"https://example.org/v1",timeoutSeconds:10};
const run = async (edit=()=>{}, mode="model", previousResponse=null) => {
  const request={requestId:"joint-echo",revisionId:"r1",text,tasks:["segmentation","pos","keywords"],mode};
  const calls=[];
  const response=await annotate(request,config,{mode,previousResponse,useCache:false,
    providerCall:async (_,__,tasks)=>{
      calls.push([...tasks]);
      const payload={tokens:structuredClone(pairs),segmentation:structuredClone(pairs),keywords:["清单"]};
      edit(payload);
      return {payload,log:{}};
    }});
  validateResponse(request,response);
  assert.equal(calls.length,1);
  return {response,calls};
};

test("pure model joint duplicate tagged streams retain exact existing tags, punctuation and code points",async()=>{
  const {response:r}=await run();
  assert.equal(r.status,"success");
  const words=r.layers.segmentation.result.items, tags=r.layers.pos.result.items;
  assert.deepEqual(tags.map(x=>[x.itemText,x.label]),pairs);
  assert.deepEqual(tags.map(x=>x.spans),words.map(x=>x.spans));
  assert.deepEqual(tags.map(x=>x.spans[0].start),[0,1,4,6,8,9,11,13,15]);
  assert.equal(r.execution.repairCalls,0);
});

test("one differing field, extra tag vector, untrusted shape or invalid label never gives a complete POS layer",async()=>{
  for (const edit of [
    p=>p.segmentation[2][1]="NOUN",
    p=>p.segmentation[3][0]="凭证",
    p=>p.segmentation.pop(),
    p=>p.segmentation[1].push("extra"),
    p=>p.posLabels=p.tokens.map(r=>r[1]),
    p=>p.pos_labels=p.tokens.map(r=>r[1]),
    p=>p.pos=p.tokens,
    p=>p.segmentation=p.tokens.map(([w,t])=>({word:w,pos:t})),
    p=>{p.tokens[4][1]=p.segmentation[4][1]="NOUN";},
    p=>{p.tokens[2][1]=p.segmentation[2][1]="PERSON";},
    p=>{p.tokens[2][1]=p.segmentation[2][1]="PUNCT";},
    p=>{p.tokens[3][0]=p.segmentation[3][0]="凭证";},
  ]) {
    const {response:r}=await run(edit);
    assert.equal(r.layers.pos.status,"failed",String(edit));
    assert.equal(r.layers.pos.result,null);
    assert.equal(r.layers.keywords.status,"success");
  }
});

test("fixed words during a POS-only retry keep the original strict contract",async()=>{
  const {response:first}=await run(p=>p.segmentation.pop());
  const {response:next,calls}=await run(undefined,"model",first);
  assert.deepEqual(calls,[["pos"]]);
  assert.equal(next.layers.pos.status,"failed");
  assert.deepEqual(first.layers.segmentation,next.layers.segmentation);
  assert.deepEqual(first.layers.keywords,next.layers.keywords);
});
