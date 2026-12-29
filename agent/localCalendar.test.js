import assert from "node:assert/strict";
import test from "node:test";
import {annotate} from "./agent.js";

test("local TIME abstains inside impossible civil dates, not valid dates or neighboring times",async()=>{
  const text="🌿公告：2100年2月29日、2026年11月31号；2000年2月29日。明天复核。";
  const cp=Array.from(text);
  const evidence=(word,which=0)=>{
    const starts=cp.flatMap((_,i)=>cp.slice(i,i+word.length).join("")===word?[i]:[]);
    return [starts[which],starts[which]+word.length,"TIME"];
  };
  const input={engine:"hanlp-portable-1.8.6",rows:[evidence("2100年"),evidence("11月"),evidence("31号")],
    uie:{state:"ready",rows:[evidence("2月29日"),evidence("2026年11月31号")]}};
  const out=await annotate({requestId:"dates",revisionId:"r",tasks:["ner"],mode:"local",text},null,{mode:"local",localNlp:input});
  assert.equal(out.layers.ner.status,"success");
  assert.deepEqual(out.layers.ner.result.items.map(x=>[x.itemText,x.label]),[["2000年2月29日","TIME"],["明天","TIME"]]);
  assert.equal(out.execution.networkCalls,0);
});
test("numeric non-Gregorian and historical expressions are not judged by the civil-calendar filter",async()=>{
  const text="农历2025年2月29日；1500年2月29日；2026年2月29日（农历）；公元前1900年2月29日。";
  const out=await annotate({requestId:"calendar",revisionId:"r",tasks:["ner"],mode:"local",text},null,{mode:"local",localNlp:{engine:"hanlp-portable-1.8.6",rows:[]}});
  assert.deepEqual(out.layers.ner.result.items.map(x=>x.itemText),["2025年2月29日","1500年2月29日","2026年2月29日","1900年2月29日"]);
});

test("do not suppress an unspecified-year leap day; suppress invalid month and day fragments",async()=>{
  const text="预约日期为2月29日。日期为2027年13月05日；另记2027年4月00日。";
  const origin=Array.from(text);
  const rows=["13月","05日","4月","00日"].map(w=>[origin.findIndex((_,i)=>origin.slice(i,i+w.length).join("")===w),w]).map(([i,w])=>[i,i+w.length,"TIME"]);
  const out=await annotate({requestId:"partial-dates",revisionId:"r",tasks:["ner"],mode:"local",text},null,{mode:"local",localNlp:{engine:"hanlp-portable-1.8.6",rows}});
  assert.deepEqual(out.layers.ner.result.items.map(x=>x.itemText),["2月29日"]);
});
