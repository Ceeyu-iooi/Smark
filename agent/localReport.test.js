import test from "node:test";
import assert from "node:assert/strict";
import {localSixItems} from "./localSixLayers.js";
import {contactReport} from "./localRecord.js";
test("reported contact carries no direct promise, payment or petition",()=>{
  assert.equal(contactReport("被告此前有过书面的承诺，后来未接听原告的来电。"),true);
  for(const t of ["被告请求原告不要回复消息。","如果被告没有接听电话。","原告承诺不接电话。","被告提到“我不接电话”。","被告接听了电话。"])
    assert.equal(contactReport(t),false,t);
});
test("local inline siblings after a heading remain source-aligned across repeated markers",()=>{
  const t="📎计划：1、测量温度；2、复核记录。下一步：1、记录数据；2、复核记录。";
  const rows=localSixItems("semantic",t,{localOnly:true}).filter(i=>i.label==="LIST_ITEM");
  assert.deepEqual(rows.map(i=>i.itemText),["1、测量温度；","2、复核记录。","1、记录数据；","2、复核记录。"]);
  for(const item of rows)
    assert.equal([...t].slice(item.spans[0].start,item.spans[0].end).join(""),item.itemText);
  for(const s of ["取值：1.25；2.34。","备注如下：1、准备资料。","他说：“1、购买；2、登记。”","1、登记；3、离开。"])
    assert.throws(()=>localSixItems("semantic",s,{localOnly:true}));
});
