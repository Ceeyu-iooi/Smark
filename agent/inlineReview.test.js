import test from "node:test";
import assert from "node:assert/strict";
import {paragraphs} from "./agent.js";
import {reconcileEntities} from "./entityEvidence.js";
import {convertItems} from "./contract.js";
import {moneyEvidence} from "./moneyEvidence.js";
import {normalizePos} from "./modelOutput.js";

test("grouped and capitalized amounts preserve alias digits and code points",()=>{
  const text="🌱原告陶某3，归还陶某3128，500元，另给陶某3人民币肆万叁仟元整。";
  const items=reconcileEntities(text,[],[],[]);
  assert.deepEqual(items.map(i=>i.itemText),["陶某3","陶某3","128，500元","陶某3","肆万叁仟元整"]);
  for(const item of items){
    const {start,end}=item.spans[0];
    assert.equal(Array.from(text).slice(start,end).join(""),item.itemText);
  }
  assert.deepEqual(moneyEvidence("支付7,125.60元，编号560元。").map(i=>i.word),["7,125.60元"]);
});
test("join adjacent location levels, never across punctuation",()=>{
  const text="映月市竹溪县青羽镇、南溪市";
  const parts=["映月市","竹溪县","青羽镇","南溪市"];
  const rows=convertItems("ner",parts.map(itemText=>({itemText,occurrence:0,label:"LOCATION"})),text);
  assert.deepEqual(reconcileEntities(text,rows,[],[]).map(i=>i.itemText),["映月市竹溪县青羽镇","南溪市"]);
});
test("legal role and list boundaries preserve source, including decimal amounts",()=>{
  const parts=["原告：林甲，","委托代理人：朱乙。","被告：孟丙。","诉讼请求：","1.补交5.8元；","2、返还样品。","事实和理由：样品缺页。","本院经审理认定事实如下：🌱"];
  assert.deepEqual(paragraphs(parts.join("")).map(i=>i.itemText),parts);
});
test("normalize common unambiguous Chinese POS labels",()=>{
  assert.equal(normalizePos("跳跃","动词"),"VERB");
  assert.equal(normalizePos("铜铃","名词"),"NOUN");
});
