import assert from "node:assert/strict";
import test from "node:test";
import {localAssertionItems} from "./localAssertionItems.js";

const tasks = ["events", "relations"];
const call = (task, text, nlp) => localAssertionItems(task, text, nlp);
function one(task,text,nlp) {
  const rows = call(task,text,nlp);
  assert.equal(rows.length,1);
  return rows[0];
}
const abstains = (task, text) => assert.throws(() => call(task,text), {code:"localEvidenceInsufficient"});
function checkSpan(item,text,expected,start) {
  const span = item.spans[0];
  assert.equal(item.spans.length,1);
  assert.equal(item.itemText,expected);
  assert.equal(span.surfaceText,expected);
  assert.equal(Array.from(text).slice(span.start,span.end).join(""),expected);
  if (start !== undefined) assert.equal(span.start,start);
}

test("transfer graph is directed between actors; event object is the thing, not guessed recipient", () => {
  const text="📦徐舟于周二在展厅把钥匙交给赵宁。";
  const event=one("events",text), edge=one("relations",text);
  checkSpan(event,text,text,0);
  checkSpan(event.roles.subject[0],text,"徐舟",1);
  checkSpan(event.roles.time[0],text,"周二",4);
  checkSpan(event.roles.location[0],text,"展厅",7);
  checkSpan(event.roles.object[0],text,"钥匙",10);
  checkSpan(edge.subject,text,"徐舟",1);
  checkSpan(edge.object,text,"赵宁",14);
  assert.equal(edge.label,"交给");
});
test("repeated sentences and repeated names are pinned occurrence by occurrence", () => {
  const text="赵宁把钥匙交给徐舟。赵宁把钥匙交给徐舟。徐舟把钥匙交给赵宁。";
  const edges=call("relations",text);
  assert.equal(edges.length,3);
  for (const [i,e] of edges.entries()) {
    checkSpan(e.subject,text,i===2?"徐舟":"赵宁",10*i);
    checkSpan(e.object,text,i===2?"赵宁":"徐舟",10*i+7);
  }
});
test("passive object-first transfer keeps the source participants in the correct positions", () => {
  const text="手册由青川中学转交给宋兰。";
  const edge=one("relations",text), event=one("events",text);
  checkSpan(edge.subject,text,"青川中学",3);
  checkSpan(edge.object,text,"宋兰",10);
  checkSpan(event.roles.object[0],text,"手册",0);
});
test("mask suffix, explicit date and grouped money remain a single exact match", () => {
  const text="2月29日，周某甲1向邓某乙2支付了3,200元。";
  const e=one("events",text);
  checkSpan(e.roles.time[0],text,"2月29日",0);
  checkSpan(e.roles.subject[0],text,"周某甲1",6);
  checkSpan(e.roles.object[0],text,"3,200元");
  checkSpan(one("relations",text).object,text,"邓某乙2");
  for (const task of tasks) abstains(task,text.replace("2月29日","2025年2月29日"));
});
test("literal acknowledgement of both recipient and object permits a non-dictionary item; changing either abstains", () => {
  const text="晨星班把磁力扣交给竹园组，竹园组当场签收了磁力扣。";
  const edge=one("relations",text), event=one("events",text);
  checkSpan(edge,text,"晨星班把磁力扣交给竹园组，",0);
  checkSpan(edge.object,text,"竹园组");
  checkSpan(event.roles.object[0],text,"磁力扣");
  for (const task of tasks) for (const s of [
    text.replace("竹园组当场","望海班当场"),text.replace("签收了磁力扣","签收了工具"),
    text.replace("当场签收","尚未签收"),text.replace("，","。"),
    text.replace("晨星班把","晨星班打算把"),text+"这只是演练样例。"
  ]) abstains(task,s);
});
test("a public meeting can yield an event; affiliation is a relation, not an invented event", () => {
  const text="青湾学院举办了春季研讨会。", e=one("events",text);
  checkSpan(e.roles.subject[0],text,"青湾学院");
  checkSpan(e.roles.object[0],text,"春季研讨会");
  assert.equal(e.label,"举办");
  const membership="邓航任职于青湾学院。", edge=one("relations",membership);
  checkSpan(edge.subject,membership,"邓航");
  checkSpan(edge.object,membership,"青湾学院");
  abstains("events",membership);
});
test("only grounded full spans from supported HanLP help resolve otherwise unknown named actors", () => {
  const text="📄陈海宁把材料交给李梅。";
  for (const task of tasks) {
    abstains(task,text);
    assert.equal(one(task,text,{engine:"hanlp-portable-1.8.6",rows:[[1,4,"PERSON"]]}).label,"交给");
    assert.throws(() => call(task,text,{engine:"hanlp-portable-1.8.6",rows:[[2,5,"PERSON"]]}));
  }
});
test("negative, hypothetical, quoted, documentary, multiple-actor, ambiguous and unsupported text abstain", () => {
  for (const task of tasks) for (const text of [
    "孙林没有向赵宁移交资料。","如果孙林把资料给赵宁，另行通知。","赵宁称：“孙林把资料交给徐舟。”",
    "样例：孙林把资料交给赵宁。","孙林和赵宁把资料交给徐舟。","孙林把资料交给赵宁并交给徐舟。",
    "孙林把资料交给自己。","孙林把资料交给赵宁？","孙林谎称把资料交给赵宁。","通知要求孙林向赵宁支付100元。",
    "孙林将会参加春季研讨会。","孙林拒绝参加春季研讨会。","甲方在会议室。","","只谈天气。"
  ]) abstains(task,text);
});
test("producer rejects unrelated layers, malformed unicode, oversized input", () => {
  assert.throws(() => call("ner","赵宁移交了合同。"), {code:"localTaskUnsupported"});
  for (const task of tasks) for (const text of ["\uD800", "文".repeat(18000)]) abstains(task,text);
});
