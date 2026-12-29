import assert from "node:assert/strict";
import test from "node:test";
import {localSixItems} from "./localSixLayers.js";
import {enrichLocalOpinion,opinionGate} from "./localOpinion.js";
const local={localOnly:true};
test("local factual scope uses complete source proposition and preserves positions",()=>{
  for(const text of [
    "云南菜也称滇菜。",
    "会议由三个工作组构成。",
    "这家店刚开业没多久，在虹莘路。",
    "学校在武珞路。",
    "图书馆在春晖路。",
  ]){
    const [item]=localSixItems("sentiment",text,local);
    assert.equal(item.label,"NEUTRAL");
    assert.equal(item.itemText,text);
    assert.deepEqual(item.spans.map(s=>[s.start,s.end]),[[0,Array.from(text).length]]);
    assert.throws(()=>localSixItems("sentiment",text,{}));
  }
  for(const text of ["这家店也称垃圾店。","店铺在路口吗？","这家店在路上很难找。"])
    assert.throws(()=>localSixItems("sentiment",text,local));
});
test("reported promotional claims refuse automatic local polarity even with model votes",()=>{
  for(const text of [
    "这家公司宣称产品非常好。",
    "门口的广告牌写道服务非常满意。",
    "不论是包装还是质量都很棒，这是广告词。",
    "服务真好，这只是宣传口号。",
  ]){
    assert.equal(opinionGate(text),null);
    assert.throws(()=>localSixItems("sentiment",text,{...local,opinions:new Map([[text,"POSITIVE"]])}));
  }
  assert.equal(localSixItems("sentiment","我很喜欢这句广告词。",local)[0].label,"POSITIVE");
  assert.equal(localSixItems("sentiment","客服说话特别耐心。",local)[0].label,"POSITIVE");
});
test("local factual proof is shared by the planner and finalizer",async()=>{
  const keys=["SEMANOTE_DUAL_NLP","SEMANOTE_UIE_HINTS"],prior=keys.map(k=>process.env[k]);
  try{
    keys.forEach(k=>process.env[k]="1");
    const text="学校在武珞路。会议由三个工作组构成。味道太咸了。";
    const calls=[];
    const evidence=await enrichLocalOpinion({mode:"local",text,tasks:["sentiment"]},null,null,async s=>{
      calls.push(s);return {opinion:["NEGATIVE",.99]};
    });
    assert.deepEqual(calls,["味道太咸了。"]);
    assert.deepEqual(localSixItems("sentiment",text,{...local,...evidence}).map(x=>x.label),["NEUTRAL","NEUTRAL","NEGATIVE"]);
  }finally{keys.forEach((k,i)=>prior[i]===undefined?delete process.env[k]:process.env[k]=prior[i]);}
});
