import test from "node:test";
import assert from "node:assert/strict";
import { annotate } from "./agent.js";
import { validateResponse } from "./contract.js";
import { readModelPos } from "./modelPosEvidence.js";

const words=["🪶","研究员","核对","记录","，","记录","清楚","。"];
const tags=["SYM","NOUN","VERB","NOUN","PUNCT","NOUN","ADJ","PUNCT"];
const zh=["符号","名词","动词","名词","标点","名词","形容词","标点符号"];
const text="🪶研究员 核对记录，记录清楚。";
const fixture={id:"fixture",model:"pure-pos",apiKey:"synthetic-test",baseUrl:"https://example.org/v1",timeoutSeconds:10};
async function run(payload,mode="model",previousResponse) {
  const req={requestId:"model-pos",revisionId:"v",text,tasks:["pos","keywords"],mode};
  const sent=[];
  const value=await annotate(req,mode==="local"?null:fixture,{mode,useCache:false,previousResponse,
    localNlp:{engine:"hanlp-portable-1.8.6",tokens:words.map((w,i)=>[w,["x","n","v","n","w","n","a","w"][i]]),keywords:["记录"],rows:[]},
    providerCall:async(_cfg,_text,tasks,context)=>{
      sent.push({tasks:[...tasks],context});
      return {payload:{...structuredClone(payload),keywords:["记录"]},log:{}};
    }});
  validateResponse(req,value);
  return {value,sent};
}
function assertExact(v) {
  const seg=v.layers.segmentation.result;
  const pos=v.layers.pos.result;
  assert.deepEqual(seg.items.map(x=>x.itemText),words);
  assert.deepEqual(pos.items.map(x=>x.label),tags);
  assert.equal(pos.dependencyResultId,seg.resultId);
  assert.deepEqual(pos.items.map(x=>x.tokenItemId),seg.items.map(x=>x.itemId));
  assert.deepEqual(pos.items.map(x=>x.spans),seg.items.map(x=>x.spans));
}
test("仅大模型：等价词面对齐的完整词性记录不再导致整层失败",async()=>{
  for(const payload of [
    {tokens:words.map((word,i)=>({word,pos:tags[i]}))},
    {tokens:words.map((text,i)=>({text,label:tags[i]}))},
    {tokens:words,posLabels:tags},
    {tokens:words.map(w=>[w]),posLabels:tags},
    {tokens:words.map((w,i)=>[w,zh[i]])},
    {segmentation:words,pos:words.map((w,i)=>[w,zh[i]])},
    {segmentation:words,pos_labels:tags},
    {segmentation:words,posLabels:tags,pos_labels:tags},
  ]) {
    const {value,sent}=await run(payload);
    assertExact(value);assert.equal(sent.length,1);
    assert.equal(value.layers.keywords.status,"success");
  }
});
test("不完整、歧义、词面矛盾或标签冲突：分词和关键词可用、词性仍失败",async()=>{
  const swap=(xs,i,j)=>xs.map((v,k)=>k===i?xs[j]:k===j?xs[i]:v);
  for(const payload of [
    {tokens:words,posLabels:tags.filter((_,i)=>i!==2)},
    {segmentation:words,posLabels:tags,pos_labels:tags.map((x,i)=>i===2?"NOUN":x)},
    {tokens:words.map((w,i)=>i===2?[w,"NOUN"]:[w]),posLabels:tags},
    {tokens:words.map((word,i)=>i===2?{word,pos:tags[i]}:{word})},
    {tokens:words,pos_labels:tags.map((x,i)=>i===2?"连词":x)},
    {tokens:words,pos_labels:tags.map((x,i)=>i===2?"UNCLEAR":x)},
    {tokens:words,pos_labels:tags.map((x,i)=>i===2?"PUNCT":x)},
    {segmentation:words,pos:swap(words,1,2).map((w,i)=>[w,tags[i]])},
    {tokens:words.map((word,i)=>({word,pos:tags[i]})),posLabels:tags.map((v,i)=>i===2?"NOUN":v)},
    {tokens:words.map((w,i)=>[w,tags[i]]),posLabels:tags.map((v,i)=>i===2?"NOUN":v)},
    {tokens:words.map((w,i)=>[w,tags[i]]),segmentation:words.flatMap(w=>w==="研究员"?["研究","员"]:[w])},
    {tokens:words,pos_labels:tags,posLabels:tags.map((v,i)=>i===4?"NOUN":v)},
    {segmentation:words,tokens:words.map((word,i)=>({word,pos:tags[i],index:999}))},
  ]) {
    const {value,sent}=await run(payload);
    assert.deepEqual(value.layers.segmentation.result.items.map(x=>x.itemText),words);
    assert.equal(value.layers.keywords.status,"success");
    assert.equal(value.layers.pos.status,"failed");
    assert.equal(value.layers.pos.result,null);assert.equal(sent.length,1);
  }
});
test("保留原分词重跑：不重新分词、不覆盖成功层与结果标识",async()=>{
  const first=(await run({segmentation:words})).value;
  assert.equal(first.layers.pos.status,"failed");
  for(const payload of [
    {pos_labels:tags}, {tokens:words.map((word,i)=>({word,pos:tags[i]}))},
    {tokens:words.map((w,i)=>i===2?[w,tags[i]]:[w]),posLabels:tags},
  ]) {
    const {value,sent}=await run(payload,"model",first);
    assertExact(value);
    assert.deepEqual(value.layers.segmentation.result,first.layers.segmentation.result);
    assert.deepEqual(value.layers.keywords.result,first.layers.keywords.result);
    assert.deepEqual(sent.map(x=>x.tasks),[["pos"]]);
    assert.deepEqual(sent[0].context.segmentation,words);
  }
});
test("仅模型兼容输入：混合模式原行为不变，本地模式零供应商调用",async()=>{
  const payload={segmentation:words,pos_labels:tags};
  // Use a valid local result: hybrid recovery is allowed, but must keep reporting
  // it as the local fallback, never silently consuming the new model dialect.
  const model=await run(payload,"model"), hybrid=await run(payload,"hybrid"),local=await run(payload,"local");
  assertExact(model.value);
  assert.equal(hybrid.sent.length,1);
  assert.equal(hybrid.value.layers.pos.status,"success");
  assert.equal(hybrid.value.execution.mode,"hybrid");
  assert.ok(hybrid.value.execution.localFallbackLayers.includes("pos"));
  assert.equal(local.value.layers.pos.status,"success");assert.equal(local.sent.length,0);
});

test("仅大模型：词面精确且重复数组同意时保留原文标点的确定性规范化",async()=>{
  const punctuation = (seq,tag)=>seq.map((v,i)=>i===4?tag:v);
  const seed=(await run({segmentation:words})).value;
  for(const retained of [undefined,seed]) {
    for(const tag of ["SYM","WP","NN","PUNCT","PU","W","标点"]) {
      const labels=punctuation(tags,tag);
      const {value,sent}=await run({
        ...(retained ? {} : {segmentation:words}),
        posLabels:labels,pos_labels:labels,
      },"model",retained);
      assertExact(value);assert.equal(sent.length,1);
      if (retained) assert.deepEqual(sent[0].tasks,["pos"]);
    }
    const {value}=await run({
      ...(retained ? {} : {segmentation:words}),
      posLabels:punctuation(tags,"PU"),pos_labels:punctuation(tags,"标点符号"),
    },"model",retained);
    assertExact(value);
  }
});
test("重复数组的标点恢复不掩盖冲突、缺失和未知词性",async()=>{
  const at=(seq,i,tag)=>seq.map((v,j)=>i===j?tag:v);
  const seed=(await run({segmentation:words})).value;
  for(const retained of [undefined,seed]) {
    for(const [a,b,code] of [
      [at(tags,4,"WP"),tags,"invalidPos"],
      [at(tags,4,"NN"),at(tags,4,"SYM"),"invalidPos"],
      [at(tags,4,"BANANA"),at(tags,4,"BANANA"),"invalidPos"],
      [at(tags,4," "),at(tags,4," "),"invalidPos"],
      [at(tags,4,null),at(tags,4,null),"invalidPos"],
      [at(tags,4,"NN"),tags.filter((_,i)=>i!==4),"posCountMismatch"],
      [at(tags,2,"PUNCT"),at(tags,2,"PUNCT"),"invalidPos"],
      [at(at(tags,4,"SYM"),2,"NOUN"),at(tags,4,"SYM"),"invalidPos"],
    ]) {
      const {value,sent}=await run({
        ...(retained ? {} : {segmentation:words}),
        posLabels:a,pos_labels:b,
      },"model",retained);
      assert.equal(value.layers.segmentation.status,"success");
      assert.equal(value.layers.keywords.status,"success");
      assert.equal(value.layers.pos.status,"failed");
      assert.equal(value.layers.pos.error.code,code);
      assert.equal(value.layers.pos.result,null);
      assert.equal(sent.length,1);
    }
  }
});

const nfcWords=["🧭","Cafe\u0301","到","北馆","；","Cafe\u0301","归档","。"];
const nfcLabels=["SYM","PROPN","VERB","NOUN","PUNCT","NOUN","VERB","PUNCT"];
const nfcText="🧭Cafe\u0301 到北馆；Cafe\u0301\r\n归档。";
const nfcEcho=nfcWords.map(w=>w.normalize("NFC"));
async function runNfc(source,payload,previousResponse) {
  const req={requestId:"model-nfc-pos",revisionId:"nfc-v",text:source,tasks:["pos"],mode:"model"};
  let calls=0;
  const value=await annotate(req,fixture,{mode:"model",useCache:false,previousResponse,
    providerCall:async()=>{calls++;return {payload:structuredClone(payload),log:{}};}});
  validateResponse(req,value);
  assert.equal(calls,1);
  return value;
}
test("仅大模型比较 NFC 等价的重复词性字段，逐词使用原文切片和原码点",async()=>{
  for(const [source,base,echo] of [
    [nfcText,nfcWords,nfcEcho],
    [nfcText.normalize("NFC"),nfcEcho,nfcWords],
    ["🧭가 收藏。",["🧭","가","收藏","。"],["🧭","가","收藏","。"]],
  ]) {
    const labels=base.length===nfcLabels.length?nfcLabels:["SYM","PROPN","VERB","PUNCT"];
    const value=await runNfc(source,{segmentation:echo,posLabels:labels,pos_labels:labels});
    assert.deepEqual(value.layers.segmentation.result.items.map(r=>r.itemText),base);
    const pos=value.layers.pos.result;
    assert.deepEqual(pos.items.map(r=>r.label),labels);
    assert.deepEqual(pos.items.map(r=>r.tokenItemId),value.layers.segmentation.result.items.map(r=>r.itemId));
    const chars=Array.from(source);
    for(const row of pos.items)
      for(const {start,end} of row.spans) assert.equal(chars.slice(start,end).join(""),row.itemText);
  }
});
test("同形词每次出现分别核对，任何显式词面或标签字段冲突都不可忽略",async()=>{
  const mk=seq=>seq.map((word,i)=>[word,nfcLabels[i]]);
  const good={segmentation:nfcEcho,tokens:mk(nfcWords),posLabels:nfcLabels,pos_labels:nfcLabels,pos:mk(nfcEcho)};
  assert.equal((await runNfc(nfcText,good)).layers.pos.status,"success");
  for(const invalid of [
    {pos_labels:nfcLabels.map((v,i)=>i===5?"PROPN":v)},
    {tokens:mk(nfcEcho).map(([w,l],i)=>i===5?[w,"PROPN"]:[w,l])},
    {pos:mk(nfcEcho).map(([w,l],i)=>i===5?[w,"PROPN"]:[w,l])},
    {pos:mk(nfcEcho).map(([w,l],i)=>i===5?[w.slice(0,1),l]:[w,l])},
    {pos_labels:nfcLabels.slice(1)},
  ]) {
    const value=await runNfc(nfcText,{...good,...invalid});
    assert.equal(value.layers.segmentation.status,"success");
    assert.equal(value.layers.pos.status,"failed");
    assert.equal(value.layers.pos.result,null);
  }
});
test("非字面等价回显只允许逐词 NFC；禁止兼容折叠、搜寻、半字素和标点修补",()=>{
  for(const [source,echo] of [
    ["Ｃａｆé。",["Café","。"]],
    ["Café。",["Сafé","。"]],
    ["Café。",["café","。"]],
    ["ﬁ Café。",["fi","Cafe\u0301","。"]],
    ["Cafe\u0301。",["Cafe","。"]],
    ["a\u0301e\u0301。",["a","\u0301é","。"]],
    ["A Cafe\u0301。",["Café","。"]],
    ["Cafe\u0301。",["Café"]],
    ["Cafe\u0301；Cafe\u0301。",["Café","Café","。"]],
    ["Cafe\u0301;",["Café",";"]],
    ["Cafe\u0301。",["Café","!","。"]],
  ]) {
    const tags=echo.map(()=>"NOUN");
    assert.equal(readModelPos({segmentation:echo,posLabels:tags,pos_labels:tags},source),null,JSON.stringify([source,echo]));
  }
});
test("词性补跑仍只接受已保留的精确词面，不扩展到 NFC 替换",async()=>{
  const first=await runNfc(nfcText,{segmentation:nfcWords});
  const newPos=await runNfc(nfcText,{segmentation:nfcEcho,posLabels:nfcLabels,pos_labels:nfcLabels},first);
  assert.equal(newPos.layers.pos.error.code,"retainedSegmentationMismatch");
  assert.deepEqual(newPos.layers.segmentation.result,first.layers.segmentation.result);
});

test("NFC 原词面依据同时覆盖了内联和单个精简词性数组",async()=>{
  const inline=(echo,labels)=>echo.map((w,i)=>labels[i]===undefined ? [w] : [w,labels[i]]);
  for(const fixture of [
    {tokens:inline(nfcEcho,nfcLabels),posLabels:nfcLabels},
    {segmentation:nfcWords,tokens:inline(nfcEcho,nfcLabels),posLabels:nfcLabels},
    {segmentation:nfcEcho,tokens:inline(nfcWords,nfcLabels),pos_labels:nfcLabels},
    {tokens:inline(nfcEcho,nfcLabels),pos:inline(nfcWords,nfcLabels)},
    {tokens:inline(nfcWords,nfcLabels.map((l,i)=>i===2?undefined:l)),posLabels:nfcLabels},
  ]) {
    const value=await runNfc(nfcText,fixture), seg=value.layers.segmentation.result, pos=value.layers.pos.result;
    assert.equal(value.layers.pos.status,"success");
    assert.deepEqual(seg.items.map(x=>x.itemText),nfcWords);
    assert.deepEqual(pos.items.map(x=>x.label),nfcLabels);
    assert.deepEqual(pos.items.map(x=>x.tokenItemId),seg.items.map(x=>x.itemId));
  }
});
test("NFC 内联词性仍拒绝短数组、标签冲突、另一个词界和替换标点",async()=>{
  const inline=(echo,labels)=>echo.map((w,i)=>labels[i]===undefined ? [w] : [w,labels[i]]);
  const bad=nfcLabels.map((l,i)=>i===5?"PROPN":l);
  for(const [fixture,expected] of [
    [{tokens:inline(nfcEcho,nfcLabels),posLabels:bad},"invalidPos"],
    [{tokens:inline(nfcEcho,nfcLabels),posLabels:nfcLabels.slice(1)},"posCountMismatch"],
    [{tokens:inline(nfcEcho,nfcLabels.map((l,i)=>i===2?undefined:l)),posLabels:bad},"invalidPos"],
    [{tokens:inline(nfcEcho,bad),posLabels:nfcLabels},"invalidPos"],
    [{tokens:inline(nfcEcho,nfcLabels),pos:inline(nfcWords,bad)},"invalidPos"],
    [{tokens:inline(nfcEcho,nfcLabels),segmentation:nfcWords.flatMap(w=>w==="北馆"?["北","馆"]:[w]),posLabels:nfcLabels},"retainedSegmentationMismatch"],
  ]) {
    const value=await runNfc(nfcText,fixture);
    assert.equal(value.layers.segmentation.status,"success");
    assert.equal(value.layers.pos.status,"failed");
    assert.equal(value.layers.pos.error.code,expected);
    assert.equal(value.layers.pos.result,null);
  }
  const tags=nfcLabels.filter((_,i)=>i!==4);
  assert.equal(readModelPos({tokens:inline(nfcEcho.filter((_,i)=>i!==4),tags),posLabels:tags},nfcText),null);
  assert.equal(readModelPos({tokens:inline(nfcEcho.map((w,i)=>i===4?"!":w),nfcLabels),posLabels:nfcLabels},nfcText),null);
});
test("新增单数组 NFC 路径不引入不完整内联流，既有字面不完整回显不回归",async()=>{
  for(const missing of [undefined,"",null]) {
    const tokens=nfcEcho.map((w,i)=>i===2 ? (missing===undefined ? [w] : [w,missing]) : [w,nfcLabels[i]]);
    const failed=await runNfc(nfcText,{tokens,posLabels:nfcLabels});
    assert.equal(failed.layers.segmentation.status,"success");
    assert.equal(failed.layers.pos.status,"failed");
    assert.equal(failed.layers.pos.result,null);
  }
  const partial=nfcWords.map((w,i)=>i===2?[w]:[w,nfcLabels[i]]);
  const ok=await runNfc(nfcText,{tokens:partial,posLabels:nfcLabels});
  assert.deepEqual(ok.layers.pos.result.items.map(r=>r.label),nfcLabels);
});
test("新绑定的 NFC 内联数组保留一致且可确认的原文标点规范化",async()=>{
  const withLabel=tag=>nfcLabels.map((old,i)=>i===4?tag:old);
  for(const [label,expect] of [["WP","success"],["SYM","success"],["NN","success"],["BANANA","failed"]]) {
    const tags=withLabel(label);
    const payload={tokens:nfcEcho.map((w,i)=>[w,tags[i]]),posLabels:tags};
    const result=await runNfc(nfcText,payload);
    assert.equal(result.layers.pos.status,expect);
    if (expect==="success") assert.deepEqual(result.layers.pos.result.items.map(r=>r.label),nfcLabels);
  }
  const wp=withLabel("WP");
  for(const fixture of [
    {tokens:nfcEcho.map((w,i)=>[w,wp[i]]),posLabels:nfcLabels},
    {tokens:nfcWords.map((w,i)=>[w,wp[i]]),posLabels:wp},
  ]) {
    assert.equal((await runNfc(nfcText,fixture)).layers.pos.error.code,"invalidPos");
  }
  const before=await runNfc(nfcText,{segmentation:nfcWords});
  const retry=await runNfc(nfcText,{tokens:nfcEcho.map((w,i)=>[w,nfcLabels[i]]),posLabels:nfcLabels},before);
  assert.equal(retry.layers.pos.error.code,"retainedSegmentationMismatch");
  assert.deepEqual(retry.layers.segmentation.result,before.layers.segmentation.result);
});

test("首次仅大模型分词完整时，显式词性数量不符不会被标点补齐掩盖",async()=>{
  const symbols=["%","；","§","。"];
  const labels=["SYM","PUNCT","SYM","PUNCT"];
  for (const vector of [[],["SYM"],[...labels,"PUNCT"]]) {
    const first=await runNfc(symbols.join(""),{segmentation:symbols,posLabels:vector});
    assert.equal(first.layers.segmentation.status,"success");
    assert.deepEqual(first.layers.segmentation.result.items.map(x=>x.itemText),symbols);
    assert.equal(first.layers.pos.status,"failed");
    assert.equal(first.layers.pos.error.code,"posCountMismatch");
    assert.equal(first.layers.pos.result,null);
    const retry=await runNfc(symbols.join(""),{posLabels:labels},first);
    assert.deepEqual(retry.layers.segmentation.result,first.layers.segmentation.result);
    assert.deepEqual(retry.layers.pos.result.items.map(x=>x.label),labels);
  }
  const {value}=await run({segmentation:words,posLabels:tags.slice(1)});
  assert.equal(value.layers.pos.error.code,"posCountMismatch");
  assert.equal(value.layers.segmentation.status,"success");
  assert.equal(value.layers.keywords.status,"success");
});

test("单个紧凑词性数组：完整标签及既有标点修复不变",async()=>{
  const symbols=["%","；","§","。"];
  for (const posLabels of [["SYM","PUNCT","SYM","PUNCT"],symbols.map(()=>"PUNCT")]) {
    const value=await runNfc(symbols.join(""),{segmentation:symbols,posLabels});
    assert.deepEqual(value.layers.pos.result.items.map(x=>x.label),posLabels);
  }
  for (const [source,payload,labels] of [
    ["风。",{tokens:[["风","NOUN"],["。","PUNCT"]]},["NOUN","PUNCT"]],
    ["风。",{segmentation:["风"],posLabels:["NOUN"]},["NOUN","PUNCT"]],
    ["。",{segmentation:["。"]},["PUNCT"]],
  ]) {
    const value=await runNfc(source,payload);
    assert.deepEqual(value.layers.pos.result.items.map(x=>x.label),labels);
  }
});

test("纯模型的规范回包也拒绝把含字母、汉字、数字的词误标为标点",async()=>{
  const words=["林岚","核对","A7","记录","。"], labels=["PROPN","VERB","X","NOUN","PUNCT"];
  const source=words.join("");
  for (const index of [0,2,3]) for (const shape of [
    tags=>({tokens:words.map((word,i)=>[word,tags[i]])}),
    tags=>({segmentation:words,posLabels:tags}),
    tags=>({tokens:words.map((word,i)=>({word,pos:tags[i]}))}),
  ]) {
    const bad=labels.map((t,i)=>i===index?"PUNCT":t);
    const first=await runNfc(source,shape(bad));
    assert.equal(first.layers.segmentation.status,"success");
    assert.equal(first.layers.pos.status,"failed");
    assert.equal(first.layers.pos.error.code,"invalidPos");
    const retry=await runNfc(source,{posLabels:bad},first);
    assert.equal(retry.layers.pos.status,"failed");
    assert.equal(retry.layers.pos.error.code,"invalidPos");
    const corrected=await runNfc(source,{posLabels:labels},retry);
    assert.deepEqual(corrected.layers.pos.result.items.map(x=>x.label),labels);
    assert.deepEqual(corrected.layers.segmentation.result,first.layers.segmentation.result);
  }
});
