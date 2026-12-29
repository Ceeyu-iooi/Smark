import test from "node:test";
import assert from "node:assert/strict";
import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";
import {buildRequest} from "./provider.js";
const cfg={id:"fixture",model:"feedback",apiKey:"offline",timeoutSeconds:10,baseUrl:"https://example.invalid"};
const text="备忘 é 和 é 归档。";
const good=[["备忘","NOUN"],["é","X"],["和","CCONJ"],["é","X"],["归档","VERB"],["。","PUNCT"]];
const dirty=good.toSpliced(3,1,["e","X"],["́","X"]);
async function run({mode="model",autoRepair=true,first=dirty,repair=good,src=text,sibling=true,tasks=["pos","keywords","paragraphs"]}={}){
  const request={requestId:"r",revisionId:"v",mode,text:src,tasks},calls=[];
  const value=await annotate(request,cfg,{mode,useCache:false,autoRepair,providerCall:async(config,input,tasks,ctx)=>{
    const body=buildRequest(config,input,tasks,ctx);calls.push({input,tasks:[...tasks],ctx:structuredClone(ctx),body});
    return {payload:{tokens:structuredClone(calls.length===1?first:repair),...(sibling?{keywords:["备忘"]}:{})},log:{}};
  }});
  validateResponse(request,value);return {value,calls};
}
test("opted-in repair includes a literal, occurrence-specific target only on the second request; no POS suggestion",async()=>{
  const {value,calls}=await run();
  assert.equal(calls.length,2);assert.equal(value.execution.repairCalls,1);
  assert.ok(!Object.hasOwn(calls[0].ctx,"graphemeFeedback"));
  assert.deepEqual(calls[1].ctx.graphemeFeedback,{units:[{start:8,end:10,source:"é"}]});
  assert.deepEqual(calls[1].tasks,["segmentation","pos"]);
  const u=JSON.parse(calls[1].body.messages[1].content);assert.deepEqual(u.graphemeFeedback,calls[1].ctx.graphemeFeedback);
  assert.ok(!calls[1].body.messages[0].content.includes("é"));assert.ok(calls[1].body.messages[0].content.includes("半开范围"));
  assert.equal(value.layers.pos.status,"success");assert.equal(value.layers.keywords.status,"success");
});
test("ignored feedback still fails closed without a third call; whole-word responses may include adjacent letters",async()=>{
  const ignored=await run({repair:dirty});assert.equal(ignored.calls.length,2);assert.equal(ignored.value.layers.pos.status,"failed");
  const r=await run({src:"unit éx。",first:[["unit","X"],["e","X"],["́x","X"],["。","PUNCT"]],
    repair:[["unit","X"],["éx","X"],["。","PUNCT"]],tasks:["pos"]});
  assert.equal(r.value.layers.pos.status,"success");assert.equal(r.value.layers.segmentation.result.items[1].itemText,"éx");
});
test("healthy, local, hybrid, disabled and generic-mismatch requests never acquire repair feedback",async()=>{
  for(const opts of [{autoRepair:false},{first:good},{mode:"hybrid"},{mode:"local"},{first:good.toSpliced(0,1,["笔记","NOUN"])}]){
    const r=await run(opts);if(opts.mode==="local")assert.equal(r.calls.length,0);
    for(const [i,c] of r.calls.entries()){
      assert.ok(!c.ctx.graphemeFeedback);
      const context=i===0 && (opts.mode??"model")==="model"
        ? {sourceGraphemes:[[3,5,"é"],[8,10,"é"]]} : {};
      assert.deepEqual(c.body,buildRequest(cfg,c.input,c.tasks,context));
    }
  }
});
test("oversized clusters cannot attach feedback but retain the existing authorized full-chunk repair",async()=>{
  const marks="́".repeat(40),r=await run({src:"e"+marks+"。",
    first:[["e","X"],[marks,"X"],["。","PUNCT"]],repair:[["e"+marks,"X"],["。","PUNCT"]],tasks:["pos"]});
  assert.equal(r.value.layers.pos.status,"success");assert.equal(r.calls.length,2);
  assert.ok(!Object.hasOwn(r.calls[1].ctx,"graphemeFeedback"));
});
test("the feedback is capped, independent failed ordinary siblings are still requested",async()=>{
  const pair=[["☕","SYM"],["️","X"]],bd=Array.from({length:6},()=>pair).flat(1),units=Array.from({length:6},()=>["☕️","SYM"]);
  const r=await run({src:"☕️ ".repeat(6)+"备忘。",first:[...bd,["备忘","NOUN"],["。","PUNCT"]],repair:[...units,["备忘","NOUN"],["。","PUNCT"]],sibling:false});
  assert.equal(r.calls.length,2);assert.equal(r.calls[1].ctx.graphemeFeedback.units.length,3);
  assert.ok(r.calls[1].tasks.includes("keywords"));assert.equal(r.value.layers.pos.status,"success");
});
