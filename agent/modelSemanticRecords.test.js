import test from "node:test";
import assert from "node:assert/strict";
import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";
const text="🌿先说明。逐项看。逐项看。";
const labels=["TOPIC","LIST_ITEM","CONCLUSION"], starts=[0,5,9];
const cfg={id:"fixture",model:"fixture",apiKey:"test",baseUrl:"https://example.org/v1",timeoutSeconds:10};
const record=(i,label=labels[i])=>({index:i,label});
async function annotateSemantic(payload) {
  const req={text,tasks:["semantic","keywords"],revisionId:"r",requestId:"test",mode:"model"};
  const result=await annotate(req,cfg,{mode:"model",useCache:false,providerCall:async()=>({
    payload:{keywords:["说明"],...payload},log:{}
  })});
  validateResponse(req,result);
  assert.equal(result.layers.keywords.status,"success");
  return result.layers.semantic;
}
test("模型输出完整显式语义记录：打乱顺序、相同句子、非 BMP 和旧格式仍正确定位",async()=>{
  for(const payload of [
    {semantic:[record(2),record(0),record(1)]},
    {semantic:[record(1),record(2),record(0)],semanticLabels:labels},
    {semantic:labels},
    {semantic:[["🌿先说明。",labels[0],0],["逐项看。",labels[1],0],["逐项看。",labels[2],1]]},
    {evidence:["🌿先说明。","逐项看。"],semantic:[[0,labels[0],0],[1,labels[1],0],[1,labels[2],1]]}
  ]) {
    const layer=await annotateSemantic(payload);
    assert.equal(layer.status,"success");
    assert.deepEqual(layer.result.items.map(i=>[i.label,i.spans[0].start]),labels.map((l,i)=>[l,starts[i]]));
  }
});
test("缺号、越界、重复、混排、未知标签、冲突字段和歧义引用一律拒绝",async()=>{
  for(const payload of [
    {semantic:[record(0),record(1)]},
    {semantic:[record(0),record(1),record(3,"OTHER")]},
    {semantic:[record(0),record(1),record(1)]},
    {semantic:[record(0),[1,labels[1]],record(2)]},
    {semantic:[record(0,"REQUEST"),record(1),record(2)]},
    {semantic:[record(0),record(1),{...record(2),occurrence:0}]},
    {semantic:[record(0),record(1),record(2)],semanticLabels:["OTHER",...labels.slice(1)]},
    {semantic:[record(0),record(1),record(2)],semantic_labels:{0:"TOPIC"}},
    {semantic:[record(0),record(1),record(2)],evidence:["逐项看。"]},
  ]) {
    const layer=await annotateSemantic(payload);
    assert.equal(layer.status,"failed");assert.equal(layer.result,null);
  }
});
