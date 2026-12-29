import test from "node:test";
import assert from "node:assert/strict";
import {enrichLocalOpinion,opinionGate} from "./localOpinion.js";
import {localSixItems} from "./localSixLayers.js";

test("personal consequences need a matching local model vote",async t=>{
  for(const text of ["每次登录都闪退。","到手全碎了。","再也不买了。"])assert.equal(opinionGate(text),"NEGATIVE");
  for(const text of ["还会回购。","真心好吃。"])assert.equal(opinionGate(text),"POSITIVE");
  for(const text of ["天气很冷。","我没有说真心好吃。","电影里写着好吃。","修复了一直打不开的问题。","到手全碎了但服务很好。"])
    assert.equal(opinionGate(text),null,text);
  for(const key of ["SEMANOTE_DUAL_NLP","SEMANOTE_UIE_HINTS"]){
    const prior=process.env[key];
    t.after(()=>prior===undefined?delete process.env[key]:process.env[key]=prior);
    process.env[key]="1";
  }
  const req={mode:"local",text:"每次登录都闪退。",tasks:["sentiment"]};
  for(const opinion of [["NEGATIVE",.6],["POSITIVE",1],null])
    assert.equal(await enrichLocalOpinion(req,null,null,async()=>({opinion})),null);
  const result=await enrichLocalOpinion(req,null,null,async()=>({opinion:["NEGATIVE",.99]}));
  assert.equal(localSixItems("sentiment",req.text,{...result,localOnly:true})[0].label,"NEGATIVE");
  for(const mode of ["hybrid","model"])
    assert.equal(await enrichLocalOpinion({...req,mode},null,null,()=>assert.fail()),null);
});
