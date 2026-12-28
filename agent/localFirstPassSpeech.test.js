import test from "node:test";
import assert from "node:assert/strict";
import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";
const tasks=["semantic","sentiment","intent","events","relations","errors"];
async function run(text){
 const req={mode:"local",requestId:"paired-evidence",revisionId:"1",text,tasks};
 const out=await annotate(req,null,{mode:"local",useCache:false,providerCall:()=>assert.fail("local only")});
 validateResponse(req,out);assert.equal(out.execution.networkCalls,0);return out.layers;
}
test("grounded whole-document events fill individual unclassified sentences without overwriting or shifting other rows",async()=>{
 for (const text of ["林澄将门禁卡送给张森。订单已经提交。","青禾公司向星宇团队递交了合同。会议已经召开。",
    "订单已经提交。林澄将门禁卡送给张森。","青禾公司向星宇团队递交了合同。订单已经提交。青禾公司向星宇团队递交了合同。"]){
  const l=await run(text);
  for(const [task,label] of [["intent","INFORM"],["sentiment","NEUTRAL"]]){
   assert.equal(l[task].status,"success");const {items}=l[task].result;
   assert.equal(items.map(x=>x.itemText).join(""),text);assert.ok(items.every(x=>x.label===label));
   assert.ok(items.every(x=>x.spans.every(s=>Array.from(text).slice(s.start,s.end).join("")===x.itemText)));
  }
  assert.equal(l.semantic.status,"failed"); // declarative prose is not implicit structural OTHER
 }
});
test("ambiguous tails, counterfactuals and quotes don't inherit neutral or informative; real semantic structure remains separate",async()=>{
 for(const text of ["林澄将门禁卡送给张森。体感有点玄。","假如林澄将门禁卡送给张森。订单已经提交。",
    "“林澄将门禁卡送给张森。”只是一个假设。"]){
   const l=await run(text);for(const k of ["intent","sentiment"])assert.equal(l[k].status,"failed");
 }
 const l=await run("主题：设备调试。\n数据已经提交。");
 assert.equal(l.semantic.status,"success");assert.deepEqual(l.semantic.result.items.map(x=>x.label),["TOPIC","OTHER"]);
});
