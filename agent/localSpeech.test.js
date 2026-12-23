import test from "node:test";
import assert from "node:assert/strict";
import {localSixItems} from "./localSixLayers.js";

test("only a fully aligned fact or explicit utterance can supply missing speech labels",()=>{
  const label=(k,t)=>localSixItems(k,t,{localOnly:true}).map(x=>x.label);
  assert.deepEqual(label("intent","陈宁把合同交给李敏。"),["INFORM"]);
  assert.deepEqual(label("sentiment","请帮我补发车票。"),["NEUTRAL"]);
  assert.deepEqual(label("intent","快递的服务态度很好。"),["INFORM"]);
  for(const t of ["张三把合同交给李敏。喔。","据说张三把合同交给了李敏。是真的吗？","假如张三向李敏支付了100元。"])
    assert.throws(()=>label("intent",t));
  for(const t of ["难道没有停车场吗？","如果停车场可以提供服务？"])
    assert.throws(()=>label("sentiment",t));
});
