import test from "node:test";
import assert from "node:assert/strict";
import {opinionGate,enrichLocalOpinion} from "./localOpinion.js";
import {localSixItems} from "./localSixLayers.js";

test("neutral, attributed, conflicting or already answered opinions never call binary UIE",()=>{
  for(const t of ["请问几点发车？","这里有服务台。","服务满意度为30%。","她表示包装很好。","服务很好但包装很差。","他很满意。","味道很好。价格太贵。"])
    assert.equal(opinionGate(t),null,t);
});
test("only local, aligned and high-confidence opinion fallback",async()=>{
  const flags=["SEMANOTE_DUAL_NLP","SEMANOTE_UIE_HINTS"];
  const prior=flags.map(k=>process.env[k]);
  try{
    flags.forEach(k=>process.env[k]="1");
    const text="味道太咸了。", req={mode:"local",text,tasks:["sentiment"]};
    assert.equal(opinionGate(text),"NEGATIVE");
    for(const opinion of [["POSITIVE",1],["NEGATIVE",.6],["NEGATIVE",Infinity],null])
      assert.equal(await enrichLocalOpinion(req,null,null,async()=>({opinion})),null);
    const evidence=await enrichLocalOpinion(req,null,null,async()=>({opinion:["NEGATIVE",.94]}));
    assert.equal(localSixItems("sentiment",text,{...evidence,localOnly:true})[0].label,"NEGATIVE");
    assert.throws(()=>localSixItems("sentiment",text,evidence));
    assert.equal(await enrichLocalOpinion({...req,mode:"hybrid"},null,null,()=>assert.fail()),null);
  }finally{
    flags.forEach((k,i)=>prior[i]===undefined?delete process.env[k]:process.env[k]=prior[i]);
  }
});
