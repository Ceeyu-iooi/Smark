import assert from "node:assert/strict";
import test from "node:test";
import {annotate} from "./agent.js";
import {convertItems, positions, validateResponse} from "./contract.js";
import {mergeLocalDateClocks} from "./localDateClock.js";

function raw(text,surface,label,i=0){
  const start=positions(text,surface)[i];
  return [start,start+Array.from(surface).length,label];
}
function entity(text,surface,label,occurrence=0){
  return convertItems("ner",[{itemText:surface,label,occurrence}],text)[0];
}

test("realistic HanLP day-tail noise releases full TIME, not the company's source span",async()=>{
  const text="🎬30日影业确认2034年3月30日　06:31开机。";
  const nlp={engine:"hanlp-portable-1.8.6",rows:[raw(text,"30日影业","ORGANIZATION"),raw(text,"30日　","ORGANIZATION")]};
  const request={requestId:"han-org",revisionId:"1",mode:"local",text,tasks:["ner"]};
  const response=await annotate(request,null,{mode:"local",localNlp:nlp});
  validateResponse(request,response);
  assert.equal(response.execution.networkCalls,0);
  assert.deepEqual(response.layers.ner.result.items.map(x=>[x.itemText,x.label,x.spans[0].start]),[
    ["30日影业","ORGANIZATION",1],
    ["2034年3月30日　06:31","TIME",positions(text,"2034年3月30日　06:31")[0]],
  ]);
});

test("only the exact classic HanLP day-tail with real trailing whitespace may be discarded",()=>{
  const text="日期为2034年3月30日　06:31。";
  const date=entity(text,"2034年3月30日","TIME");
  for (const [word,label,source] of [
    ["30日","ORGANIZATION","hanlp-portable-1.8.6"],
    ["0日　","ORGANIZATION","hanlp-portable-1.8.6"],
    ["30日　06","ORGANIZATION","hanlp-portable-1.8.6"],
    ["30日　","LOCATION","hanlp-portable-1.8.6"],
    ["30日　","ORGANIZATION","uie-only"],
  ]) {
    const org=entity(text,word,label);
    assert.deepEqual(mergeLocalDateClocks(text,[date,org],{engine:source,rows:[raw(text,word,label)]}),[date,org],word+source);
  }
  const org=entity(text,"30日　","ORGANIZATION");
  assert.deepEqual(mergeLocalDateClocks(text,[date,org],{engine:"hanlp-portable-1.8.6",rows:[]}),[date,org]);
});

test("invalid dates, heading-only dates, and additional conflicts leave all evidence untouched",()=>{
  for(const [text,dateWord] of [
    ["表内写成2029年2月30日　09:35。","2029年2月30日"],
    ["原日期为2034年3月30日　\n06:31。","2034年3月30日"],
    ["另一条日期为2034年3月30日　06:80。","2034年3月30日"],
  ]){
    const items=[entity(text,dateWord,"TIME"),entity(text,"30日　","ORGANIZATION")];
    const nlp={engine:"hanlp-portable-1.8.6",rows:[raw(text,"30日　","ORGANIZATION")]};
    assert.deepEqual(mergeLocalDateClocks(text,items,nlp),items);
  }
  const text="档案于2034年3月30日　06:31生效。";
  const items=[entity(text,"2034年3月30日","TIME"),entity(text,"30日　","ORGANIZATION"),entity(text,"06:31","PERSON")];
  const nlp={engine:"hanlp-portable-1.8.6",rows:[raw(text,"30日　","ORGANIZATION")]};
  assert.deepEqual(mergeLocalDateClocks(text,items,nlp),items);
});

test("a stale classic-HanLP offset cannot erase competing date evidence",()=>{
  const text="日期为2034年3月30日　06:31。";
  const date=entity(text,"2034年3月30日","TIME"), org=entity(text,"30日　","ORGANIZATION");
  const legacy={engine:"hanlp-portable-1.8.6",rows:[raw(text,"30日　","ORGANIZATION")]};
  assert.deepEqual(mergeLocalDateClocks(text,[date,org],{...legacy,stages:{rows:"unavailable"}}),[date,org]);
  assert.deepEqual(mergeLocalDateClocks(text,[date,org],{...legacy,stages:{keywords:"ready"}}),[date,org]);
  assert.equal(mergeLocalDateClocks(text,[date,org],legacy)[0].itemText,"2034年3月30日　06:31");
  assert.equal(mergeLocalDateClocks(text,[date,org],{...legacy,stages:{rows:"ready"}})[0].itemText,"2034年3月30日　06:31");
});
