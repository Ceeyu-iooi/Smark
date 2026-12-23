import assert from "node:assert/strict";
import test from "node:test";
import {enrichLocalOpinion,opinionGate} from "./localOpinion.js";
import {localSixItems} from "./localSixLayers.js";

test("short reviews require a grounded opinion in each unresolved sentence",async()=>{
  const flags=["SEMANOTE_DUAL_NLP","SEMANOTE_UIE_HINTS"], prior=flags.map(k=>process.env[k]);
  try {
    for(const k of flags)process.env[k]="1";
    const text="配送一直等不到。味道太咸了。味道太咸了。";
    const req={mode:"local",tasks:["sentiment"],text};
    const calls=[];
    const nlp=await enrichLocalOpinion(req,null,null,async s=>{
      calls.push(s);
      return {opinion:["NEGATIVE",.99]};
    });
    assert.equal(calls.length,2);
    const items=localSixItems("sentiment",text,{...nlp,localOnly:true});
    assert.deepEqual(items.map(x=>x.label),["NEGATIVE","NEGATIVE","NEGATIVE"]);
    assert.equal(items.at(-1).spans[0].start,text.lastIndexOf("味道"));
    assert.equal(await enrichLocalOpinion(req,null,null,async()=>({opinion:["NEGATIVE",.9]})),null);
    const keep={rows:[]};
    assert.equal(await enrichLocalOpinion({...req,text:"味道太咸了。他说“太咸了”。"},keep,null,()=>assert.fail()),keep);
  } finally {flags.forEach((k,i)=>prior[i]===undefined?delete process.env[k]:process.env[k]=prior[i]);}
});
test("do not classify a mention of a sentiment, a statistic, or an unresolved contradiction",()=>{
  for(const t of ["差评率为10%。","这款产品的配送效率如何？","服务很好但是价格太贵。","老师提到好吃这个词。","服务态度很好，也很差。","假设送餐超时。"])
    assert.equal(opinionGate(t),null,t);
});
test("local lexical opinions and model votes share the attribution guard",()=>{
  for(const text of ["她说酒店非常好。","我们研究好评分类。","商家诱导顾客给好评。"]){
    assert.throws(()=>localSixItems("sentiment",text,{
      localOnly:true,opinions:new Map([[text,"POSITIVE"]])
    }),{code:"localNoEvidence"});
    assert.equal(opinionGate(text),null);
  }
  assert.equal(localSixItems("sentiment","我很喜欢这门课程。",{localOnly:true})[0].label,"POSITIVE");
  assert.equal(localSixItems("sentiment","客服说话很差。",{localOnly:true})[0].label,"NEGATIVE");
});
