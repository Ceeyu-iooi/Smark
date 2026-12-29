import assert from "node:assert/strict";
import test from "node:test";
import {localSixItems} from "./localSixLayers.js";
import {enrichLocalOpinion} from "./localOpinion.js";
const local={localOnly:true};
test("local universal-aspect assertions and repeated praise use complete source spans",()=>{
  for(const [text,label] of [
    ["不论是环境还是服务都令人惊喜。","POSITIVE"],
    ["这款耳机不管是音质还是做工都令人失望。","NEGATIVE"],
    ["不论是环境还是服务都不满意。","NEGATIVE"],
    ["不论是环境还是服务都没有让我失望。","POSITIVE"],
    ["赞赞赞！","POSITIVE"],
  ]){
    const [item]=localSixItems("sentiment",text,local);
    assert.equal(item.label,label);assert.equal(item.itemText,text);
    assert.equal(item.spans[0].start,0);assert.equal(item.spans[0].end,Array.from(text).length);
    assert.throws(()=>localSixItems("sentiment",text,{}));
  }
});
test("universal rescue never treats mention, uncertainty, question, or contrast as direct opinion",()=>{
  for(const text of [
    "客服说不论是环境还是服务都令人惊喜。",
    "这家店声称不论是环境还是服务都令人惊喜。",
    "这家店宣传不论是环境还是服务都令人惊喜。",
    "不论是环境还是服务都可能令人惊喜。",
    "不论是环境还是服务都让人很开心吗？",
    "不论是环境还是服务都很满意，但太贵。",
    "赞赞赞是这次问卷的选项。",
    "赞赞赞？",
    "无论是环境还是味道都令人惊喜的宣传语。",
  ]) assert.throws(()=>localSixItems("sentiment",text,local));
});
test("local universal direct proof does not block remaining opinion probes",async()=>{
  const keys=["SEMANOTE_DUAL_NLP","SEMANOTE_UIE_HINTS"],prior=keys.map(k=>process.env[k]);
  try{
    for(const k of keys)process.env[k]="1";
    const text="不论是环境还是服务都令人惊喜。味道太咸了。";
    const calls=[];
    const evidence=await enrichLocalOpinion({mode:"local",text,tasks:["sentiment"]},null,null,async s=>{
      calls.push(s);return {opinion:["NEGATIVE",.99]};
    });
    assert.deepEqual(calls,["味道太咸了。"]);
    assert.deepEqual(localSixItems("sentiment",text,{...evidence,...local}).map(x=>x.label),["POSITIVE","NEGATIVE"]);
  }finally{keys.forEach((k,i)=>prior[i]===undefined?delete process.env[k]:process.env[k]=prior[i]);}
});
