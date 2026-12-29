import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { mapBounded } from "./chunkPlan.js";
import { validateResponse } from "./contract.js";

const parent = resolve("profile/verification/immersive");
await mkdir(parent, { recursive: true });
const root = await mkdtemp(resolve(parent, "efficiency-"));
process.env.SEMANOTE_RUNTIME_ROOT = root;
const { annotate } = await import("./agent.js");
const { cacheIdentity } = await import("./provider.js");
after(async () => {
  assert.ok(root.startsWith(parent + sep));
  await rm(root, { recursive: true });
});
const config = () => ({
  id: "fixture", model: randomUUID(), baseUrl: "https://example.org/v1",
  apiKey: randomUUID(), timeoutSeconds: 20, maxOutputTokens: 512,
});
const request = (text, tasks) => ({ text, tasks, requestId: randomUUID(), revisionId: randomUUID() });
const log = { promptTokens: 111, cachedTokens: 64, completionTokens: 21 };
const block = char => char.repeat(31) + "。";

test("bounded inference handles reverse completion, repeated blocks and exact offsets", async () => {
  const cfg = config(), progress = [];
  const input = request(["甲","乙","甲","丙"].map(block).join(""), ["ner","semantic","paragraphs"]);
  let active = 0, peak = 0, calls = 0;
  // Synchronize the first two calls regardless of filesystem/cache lookup latency.
  const started = Promise.withResolvers(), secondFinished = Promise.withResolvers();
  const result = await annotate(input, cfg, {
    concurrency: 2,
    onProgress: event => { if ("completedChunks" in event) progress.push(event.completedChunks); },
    providerCall: async (_, text) => {
      peak = Math.max(peak, ++active);
      calls++;
      if (text.startsWith("甲")) {
        started.resolve();
        await secondFinished.promise;
      } else if (text.startsWith("乙")) {
        await started.promise;
        secondFinished.resolve();
      }
      active--;
      return { payload: { ner: [[text[0],"PERSON",0]], semantic: { 0: "TOPIC" } }, log };
    },
  });
  assert.equal(result.status, "success");
  validateResponse(input, result);
  assert.equal(peak, 2);
  assert.equal(calls, 3);
  assert.equal(result.execution.promptTokens, 333);
  assert.equal(result.execution.uniqueChunks, 3);
  assert.equal(result.execution.reusedLayers, 2);
  assert.equal(result.execution.requestedLayers, 8);
  assert.deepEqual(progress, [...progress].sort((a,b) => a-b));
  assert.equal(progress.at(-1), 4);
  assert.deepEqual(result.layers.ner.result.items.map(i => i.spans[0].start), [0,32,64,96]);
  const warm = await annotate(input, cfg, { providerCall: assert.fail });
  assert.equal(warm.execution.networkCalls, 0);
  assert.equal(warm.execution.reusedLayers, 8);
  validateResponse(input, warm);
});

test("repeated failures are not billed again within a job and only failed layers need a retry", async () => {
  const cfg = config(), input = request(block("玉").repeat(3), ["ner","intent"]);
  const result = await annotate(input, cfg, {
    providerCall: async () => ({ payload: { ner: [], intentLabels: [] }, log }),
  });
  assert.equal(result.status, "partialFailure");
  assert.equal(result.execution.networkCalls, 1);
  assert.equal(result.layers.intent.error.code, "incompleteSentenceLabels");
  const retry = await annotate(input, cfg, { previousResponse: result,
    providerCall: async (_, text, tasks) => {
      assert.deepEqual(tasks, ["intent"]);
      return { payload: { intentLabels: ["INFORM"] }, log };
    },
  });
  assert.equal(retry.execution.networkCalls, 1);
  assert.equal(retry.status, "success");
  validateResponse(input, retry);
});

test("layout reuse preserves CRLF, emoji, POS dependencies and full source paragraphs", async () => {
  const cfg = config(), tasks = ["pos","ner","paragraphs","events","keywords"];
  const text = "🍃苏禾画花。";
  const first = await annotate(request(text, tasks), cfg, { providerCall: async () => ({ log, payload: {
    tokens: [["🍃","SYM"],["苏禾","PROPN"],["画","VERB"],["花","NOUN"],["。","PUNCT"]],
    ner: [["苏禾","PERSON",0]], keywords: ["花"],
    events: [{sentenceIndex:0,label:"绘画",roles:{subject:["苏禾"],object:["花"]}}],
  } }) });
  assert.equal(first.status, "success");
  const input = request("\r\n  "+text+"\n", tasks);
  const result = await annotate(input, cfg, { providerCall: assert.fail });
  assert.equal(result.execution.networkCalls, 0);
  assert.equal(result.layers.events.result.items[0].roles.subject[0].spans[0].start, 5);
  assert.equal(result.layers.paragraphs.result.items.map(i => i.itemText).join(""), input.text);
  validateResponse(input, result);
  const changed = await annotate(request("🍃苏禾 画花。", ["ner"]), cfg, {
    providerCall: async () => ({ payload: { ner: [] }, log }),
  });
  assert.equal(changed.execution.networkCalls, 1);
});

test("old exact padded cache is revalidated against the core, not discarded", async () => {
  const cfg = config(), input = request("  杨柳。\n", ["ner"]);
  const dir = resolve(root, "annotation-cache");
  await mkdir(dir, {recursive:true});
  await writeFile(resolve(dir, cacheIdentity(cfg, input.text)+".json"),
    JSON.stringify({ner:[{itemText:"杨柳",label:"PERSON",occurrence:0}]}));
  const result = await annotate(input, cfg, {providerCall: assert.fail});
  assert.equal(result.execution.networkCalls, 0);
  assert.equal(result.layers.ner.result.items[0].spans[0].start, 2);
  validateResponse(input, result);
  const clean = await annotate(request("杨柳。", ["ner"]), cfg, {providerCall: assert.fail});
  assert.equal(clean.execution.networkCalls, 0);
  assert.equal(clean.layers.ner.result.items[0].spans[0].start, 0);
});

test("classification maps and equivalent labels still require all source units", async () => {
  const input = request("向左，向右。", ["semantic"]);
  for (const [payload, expected] of [
    [{semantic:{0:"TOPIC",1:"OTHER"}}, true],
    [{semantic_labels:["TOPIC","OTHER"]}, true],
    [{semanticLabels:[{index:"1",label:"OTHER"},{index:"0",label:"TOPIC"}]}, true],
    [{semantic:["TOPIC","OTHER"]}, true],
    [{semantic:{1:"OTHER"}}, false],
    [{semanticLabels:[["0","TOPIC"],[0,"OTHER"]]}, false],
    [{semanticLabels:["TOPIC","INVALID"]}, false],
    [{semanticLabels:["TOPIC"],semantic:["TOPIC","OTHER"]}, false],
    [{}, false],
  ]) {
    const result = await annotate(input, config(), { useCache:false, providerCall:async()=>({payload,log}) });
    assert.equal(result.status, expected ? "success" : "failed");
    if (expected) assert.deepEqual(result.layers.semantic.result.items.map(i=>i.label), ["TOPIC","OTHER"]);
    validateResponse(input, result);
  }
});

test("same surface can be a person or a solar term and ambiguous roles stay unresolved", async () => {
  const input = request("小满到了西湖。小满说：“小满是节气。”", ["ner","events","relations"]);
  const payload = {
    ner: [["小满","PERSON","1"],["西湖","LOCATION",0],["小满","PERSON","2"],["小满","TIME","3"]],
    events: [{sentenceIndex:"1",label:"陈述",roles:{subject:[{itemText:"小满",occurrence:"1"}]}}],
    relations: [{sentenceIndex:0,label:"示例",subject:{itemText:"小满",sentenceIndex:1},object:"西湖"}],
  };
  const result = await annotate(input, config(), { useCache:false, providerCall:async()=>({payload, log}) });
  const entities = result.layers.ner.result.items;
  assert.deepEqual(entities.map(x => [x.spans[0].start,x.label]),
    [[0,"PERSON"],[4,"LOCATION"],[7,"PERSON"],[12,"TIME"]]);
  assert.equal(result.layers.events.result.items[0].roles.subject[0].spans[0].start,7);
  assert.equal(result.layers.relations.error.code, "ambiguousRole");
  validateResponse(input,result);
});

test("synthetic mixed-meaning fixture keeps the four explicit mentions and all three clauses", async () => {
  const input = request("小满到了西湖。小满说：“小满是节气。”", ["ner","semantic"]);
  const payload = {
    ner: [["小满","PERSON",0],["西湖","LOCATION",0],["小满","PERSON",1],["小满","TIME",2]],
    semanticLabels: {0:"TOPIC",1:"OTHER",2:"EXPLANATION"},
  };
  const result = await annotate(input, config(), { useCache:false, providerCall:async()=>({payload, log}) });
  validateResponse(input, result);
  assert.equal(result.status, "success");
  assert.deepEqual(result.layers.ner.result.items.map(item => [item.spans[0].start, item.label]),
    [[0,"PERSON"],[4,"LOCATION"],[7,"PERSON"],[12,"TIME"]]);
  assert.equal(result.layers.semantic.result.items.map(i => i.itemText).join(""), input.text);
});

test("mixed POS repair never requests or discards the cached segmentation", async () => {
  const cfg = config(), text = "读书。";
  await annotate(request(text, ["segmentation"]), cfg, {
    providerCall:async()=>({payload:{segmentation:["读","书","。"]},log}),
  });
  const input = request(text, ["pos","ner"]);
  const result = await annotate(input,cfg,{
    providerCall:async(_, source, tasks, context) => {
      assert.deepEqual(tasks,["pos","ner"]);
      assert.deepEqual(context.segmentation, ["读","书","。"]);
      return { payload:{tokens:[["读书","VERB"],["。","PUNCT"]],ner:[]},log };
    },
  });
  assert.equal(result.layers.segmentation.status,"success");
  assert.equal(result.layers.ner.status,"success");
  assert.equal(result.layers.pos.status,"failed");
  validateResponse(input,result);
  const next = await annotate(request(text,["segmentation","ner"]),cfg,{providerCall:assert.fail});
  assert.equal(next.execution.networkCalls,0);
  assert.equal(next.status,"success");
});

test("stop dispatch after rate limit and drain outstanding work on fatal errors", async () => {
  const input = request(["甲","乙","丙","丁"].map(block).join(""), ["ner"]);
  const result = await annotate(input, config(), { concurrency:1, useCache:false,
    providerCall:async()=>{throw Object.assign(Error("fixture"),{code:"providerRateLimited"});},
  });
  assert.equal(result.execution.networkCalls, 1);
  assert.equal(result.layers.ner.error.code, "providerRateLimited");
  const started = [], finished = [];
  await assert.rejects(mapBounded([0,1,2], 2, async i => {
    started.push(i);
    if (!i) { await delay(2); throw Error("fixture"); }
    await delay(10);
    finished.push(i);
  }), /fixture/);
  assert.deepEqual(started,[0,1]);
  assert.deepEqual(finished,[1]);
  await assert.rejects(mapBounded([],5,()=>{}), {code:"invalidConcurrency"});
});

test("sentence-local entity indexes distinguish names, solar terms and ordinary nouns", async () => {
  for (const { text, ner, starts } of [
    { text: "植物园里，小满正在浇花。小满时节，花开满园。",
      ner: [["小满","PERSON",0,0],["小满","TIME",1,0]], starts: [5,12] },
    { text: "植物园海棠开了，海棠在修剪花枝。",
      ner: [["海棠","PERSON",0,1]], starts: [8] },
    { text: "🌿海棠。\r\n海棠。海棠。", ner: [["海棠","PER","2","0"]], starts: [9] },
    { text: "白露来访。白露和白露。",
      ner: [["白露","TIME",1,1],["白露","PERSON",1,2]], starts: [5,8] },
  ]) {
    const input = request(text, ["ner"]);
    const result = await annotate(input, config(), { useCache: false,
      providerCall: async (_, source, tasks, context) => {
        assert.deepEqual(tasks, ["ner"]);
        assert.equal(context.sentences.join(""), source.replaceAll("\r\n", ""));
        return { payload: { ner }, log };
      } });
    validateResponse(input, result);
    assert.equal(result.status, "success");
    assert.deepEqual(result.layers.ner.result.items.map(i => i.spans[0].start), starts);
    assert.deepEqual(result.layers.ner.result.items.map(i => i.label),
      ner.map(row => row[1] === "PER" ? "PERSON" : row[1]));
  }
});

test("a unique match within the specified sentence overrides a noisy occurrence only there", async () => {
  const input = request("海棠开花。海棠回来了。", ["ner"]);
  const result = await annotate(input, config(), { useCache: false, providerCall: async () =>
    ({ payload: { ner: [{ itemText: "海棠", label: "PERSON", sentenceIndex: "1", occurrence: 55 }] }, log }) });
  validateResponse(input, result);
  assert.deepEqual(result.layers.ner.result.items.map(i => i.spans[0].start), [5]);
});

test("invalid mentions cannot relocate or erase independently verified rows", async () => {
  const input = request("小禾读书。小禾回家。林舟到场。", ["ner", "keywords"]);
  const result = await annotate(input, config(), { useCache: false, providerCall: async () =>
    ({ payload: { keywords: ["读书"], ner: [
      ["小禾","PERSON",1,0], ["小禾","PERSON",1,0], ["林舟","PERSON",2,0],
      ["小禾","PERSON",2,0], ["小禾","PERSON",77,0], ["小禾","PERSON"],
      ["小禾","BAD",0,0], ["虚构","LOCATION",0,0], null,
    ] }, log }) });
  validateResponse(input, result);
  assert.equal(result.status, "partialFailure");
  assert.equal(result.layers.ner.result, null);
  assert.equal(result.execution.networkCalls, 1);
  assert.deepEqual(result.entityReview, { rejected: 6, rows: [
    { itemText: "小禾", label: "PERSON", occurrence: 1 },
    { itemText: "林舟", label: "PERSON", occurrence: 0 },
  ] });
  const { manual } = await import("./agent.js");
  const draft = manual({ ...input, layers: { ner: result.entityReview.rows } });
  assert.deepEqual(draft.layers.ner.result.items.map(i => i.spans[0].start), [5,10]);
  result.entityReview.rows[0].occurrence = 88;
  assert.throws(() => validateResponse(input, result), { code: "invalidOccurrence" });
});

test("mixed chunks retain exact review positions, retry only the incomplete block and clear review", async () => {
  const cfg = config(), input = request(block("甲") + block("乙") + block("甲"), ["ner"]);
  const result = await annotate(input, cfg, { providerCall: async (_, text) => ({
    payload: { ner: text[0] === "甲" ? [["甲","PERSON",0,2]] :
      [["乙","PERSON",0,4], ["乙","PERSON",0,98]] }, log,
  }) });
  validateResponse(input, result);
  assert.equal(result.status, "failed");
  assert.equal(result.entityReview.rejected, 1);
  assert.deepEqual(result.entityReview.rows.map(r => r.occurrence), [2,4,33]);
  const retry = await annotate(input, cfg, { previousResponse: result, providerCall: async (_, text, tasks) => {
    assert.equal(text, block("乙"));
    assert.deepEqual(tasks, ["ner"]);
    return { payload: { ner: [["乙","PERSON",0,4]] }, log };
  } });
  validateResponse(input, retry);
  assert.equal(retry.execution.networkCalls, 1);
  assert.equal(retry.entityReview, undefined);
  assert.deepEqual(retry.layers.ner.result.items.map(i => i.spans[0].start), [2,36,66]);
  const warm = await annotate(input, cfg, { providerCall: assert.fail });
  assert.equal(warm.execution.networkCalls, 0);
  validateResponse(input, warm);
});

test("HanLP hints anchor the second identical sentence, corrections and literal additions", async () => {
  const cfg = { ...config(), maxOutputTokens: 8192 };
  const sentence = "林晓舟于2025年10月18日在南京玄武湖公园参加秋季公益长跑比赛。";
  const input = request(sentence.repeat(2), ["ner", "relations", "events"]);
  const localNlp = { engine: "hanlp-portable-1.8.6", rows: [
    [0,3,"PERSON"],[16,18,"LOCATION"],[34,37,"LOCATION"],[50,52,"LOCATION"],
  ] };
  const result = await annotate(input,cfg,{localNlp,providerCall:async (_,text,tasks,context) => {
    assert.equal(context.mentions.length,6);
    assert.deepEqual(context.mentions[4],["2025年10月18日","TIME",1,0]);
    return { payload: {
      ner: [0,1,["南京玄武湖公园","LOCATION",0,0],[3,"PERSON"],4,["南京玄武湖公园","LOCATION",1,0]],
      relations: [{sentenceIndex:1,label:"到访",subject:3,object:5}],
      events: [{sentenceIndex:1,label:"参赛",roles:{subject:[3],time:[4],location:["南京玄武湖公园"]}}],
    },log };
  }});
  validateResponse(input,result);
  assert.equal(result.status,"success");
  assert.deepEqual(result.layers.ner.result.items.map(i=>[i.spans[0].start,i.label]),
    [[0,"PERSON"],[4,"TIME"],[16,"LOCATION"],[34,"PERSON"],[38,"TIME"],[50,"LOCATION"]]);
  const relation = result.layers.relations.result.items[0];
  assert.equal(relation.subject.spans[0].start,34);
  assert.equal(relation.object.spans[0].start,50);
  assert.equal(result.layers.events.result.items[0].roles.time[0].spans[0].start,38);
  const warm = await annotate(input,cfg,{localNlp,providerCall:assert.fail});
  validateResponse(input,warm);
  assert.equal(warm.execution.networkCalls,0);
  assert.equal(warm.execution.localNlp.offered,0);
  assert.deepEqual(warm.layers.ner.result.items.map(i=>i.spans),result.layers.ner.result.items.map(i=>i.spans));
});

test("bad references never become successes, leak across sentences or poison cache", async () => {
  const cfg = config(), input = request("北京见。北京见。",["ner","events","relations"]);
  const localNlp = { engine:"hanlp-portable-1.8.6",rows:[[0,2,"LOCATION"],[4,6,"LOCATION"]] };
  const result = await annotate(input,cfg,{localNlp,providerCall:async()=>({payload:{
    ner:[0,99], events:[{sentenceIndex:1,label:"见面",roles:{location:[0]}}],
    relations:[{sentenceIndex:0,label:"位于",subject:0,object:2}],
  },log})});
  validateResponse(input,result);
  assert.equal(result.status,"failed");
  assert.equal(result.entityReview.rows.length,1);
  assert.equal(result.layers.events.error.code,"invalidEvidenceReference");
  assert.equal(result.layers.relations.error.code,"invalidEvidenceReference");
  const retry = await annotate(input,cfg,{localNlp,previousResponse:result,
    providerCall:async()=>({payload:{ner:[0,1],events:[],relations:[]},log})});
  validateResponse(input,retry);
  assert.equal(retry.status,"success");
  const unavailable = await annotate(input,cfg,{localNlp:{engine:"unavailable"},providerCall:async(_,t,k,c)=>{
    assert.equal(c.mentions,undefined);
    return {payload:{ner:[["北京","LOCATION",1,0]],events:[],relations:[]},log};
  }});
  assert.equal(unavailable.execution.networkCalls,1);
  assert.equal(unavailable.layers.ner.result.items[0].spans[0].start,4);
});

test("offset hints respect emoji, whitespace, second chunk and currency boundaries",async()=>{
  const input = request(block("甲")+"  🌱买花20元，李明付费。",["ner"]);
  const localNlp={engine:"hanlp-portable-1.8.6",rows:[[41,43,"PERSON"],[31,35,"LOCATION"],[-3,6,"PERSON"]]};
  const result=await annotate(input,config(),{localNlp,useCache:false,providerCall:async(_,text,tasks,c)=>{
    if(text.startsWith("甲"))return {payload:{ner:[]},log};
    assert.deepEqual(c.mentions,[["20元","MONEY",0,0],["李明","PERSON",0,0]]);
    return {payload:{ner:[0,1]},log};
  }});
  validateResponse(input,result);
  assert.deepEqual(result.layers.ner.result.items.map(x=>x.spans[0].start),[37,41]);
});

test("a solar term and a person's name can have different classes in adjacent sentences",async()=>{
  const input=request("白露到了。白露到北京参赛。",["ner","relations","events"]);
  const localNlp={engine:"hanlp-portable-1.8.6",rows:[[0,2,"TIME"],[5,7,"TIME"],[8,10,"LOCATION"]]};
  const payload={"ner":[[1,"PERSON"],2],"relations":[{"sentenceIndex":1,"label":"到访","subject":1,"object":2}],"events":[{"sentenceIndex":1,"label":"参赛","roles":{"subject":[1],"location":[2]}}]};
  const result=await annotate(input,config(),{localNlp,useCache:false,providerCall:async()=>({payload,log})});
  validateResponse(input,result);
  assert.equal(result.status,"success");
  assert.deepEqual(result.layers.ner.result.items.map(i=>i.label),["PERSON","LOCATION"]);
  assert.equal(result.layers.events.result.items[0].roles.subject[0].spans[0].start,5);
  assert.equal(result.layers.relations.result.items[0].subject.spans[0].start,5);
});

test("changing hints invalidates only the dependent layers, preserving unrelated cached work",async()=>{
  const cfg=config(), text="李明去杭州。", input=request(text,["ner","keywords"]);
  const localNlp={engine:"hanlp-portable-1.8.6",rows:[[0,2,"PERSON"]]};
  const first=await annotate(input,cfg,{localNlp,providerCall:async()=>({payload:{ner:[0],keywords:["杭州"]},log})});
  assert.equal(first.status,"success");
  const keywords=await annotate(request(text,["keywords"]),cfg,{providerCall:assert.fail});
  assert.equal(keywords.execution.networkCalls,0);
  const next=await annotate(input,cfg,{localNlp:{...localNlp,rows:[[3,5,"LOCATION"]]},
    providerCall:async(_,t,tasks)=>{
      assert.deepEqual(tasks,["ner"]);
      return {payload:{ner:[0]},log};
    }});
  assert.equal(next.layers.ner.result.items[0].itemText,"杭州");
  assert.equal(next.execution.reusedLayers,1);
});

test("decimal candidate keys preserve repeated names, label corrections and partial encodings", async () => {
  const input = request("林舟在杭州遇见林舟。", ["ner"]);
  const localNlp = {engine:"hanlp-portable-1.8.6", rows:[[0,2,"PERSON"],[3,5,"LOCATION"],[7,9,"PERSON"]]};
  for (const ner of [
    ["0","1","2"], [[0],["1"],[2]], [["0","PERSON"],["1","LOCATION"],["2","PERSON"]],
    [{id:0}, {mentionId:"1",itemText:"杭州"}, {mentionIndex:2,sentenceIndex:0,occurrence:1}],
    [[0,"PERSON",0,0],1,[2,"PERSON",0,1]],
  ]) {
    const cfg = config();
    const result = await annotate(input,cfg,{localNlp,providerCall:async()=>({payload:{ner},log})});
    validateResponse(input,result);
    assert.equal(result.status,"success");
    assert.deepEqual(result.layers.ner.result.items.map(i => i.spans[0].start),[0,3,7]);
    const warm = await annotate(input,cfg,{localNlp,providerCall:assert.fail});
    assert.equal(warm.execution.networkCalls,0);
    validateResponse(input,warm);
  }
});

test("contradictory, ambiguous and missing IDs never replace literal evidence", async()=>{
  const input=request("林舟在杭州等0号车。",["ner"]);
  const localNlp={engine:"hanlp-portable-1.8.6",rows:[[0,2,"PERSON"],[3,5,"LOCATION"]]};
  const result=await annotate(input,config(),{localNlp,useCache:false,
    providerCall:async()=>({payload:{ner:[["0","PERSON"],{id:1,itemText:"林舟"},["0","TIME",0,0],
      {id:1,sentenceIndex:2},["1"],"99",true,"01",null,[1,"LOCATION",0,4]]},log})});
  validateResponse(input,result);
  assert.equal(result.layers.ner.status,"failed");
  assert.deepEqual(result.layers.ner.error.issues,{ambiguousEntityReference:1,conflictingEntityReference:3,
    invalidEntityReference:1,invalidEntityShape:3});
  assert.deepEqual(result.entityReview.rows.map(i=>i.itemText),["0","杭州"]);
  assert.equal(result.entityReview.source,undefined);
});

test("all rejected references keep local suggestions separate from success and cache",async()=>{
  const input=request("小林回家。小林回家。",["ner"]);
  const localNlp={engine:"hanlp-portable-1.8.6",rows:[[0,2,"PERSON"],[5,7,"PERSON"]]};
  const cfg=config();
  const failed=await annotate(input,cfg,{localNlp,providerCall:async()=>({payload:{ner:["9",false]},log})});
  validateResponse(input,failed);
  assert.equal(failed.layers.ner.result,null);
  assert.equal(failed.entityReview.source,"local");
  assert.deepEqual(failed.entityReview.rows.map(i=>i.occurrence),[0,1]);
  const empty=await annotate(input,cfg,{localNlp,previousResponse:failed,
    providerCall:async()=>({payload:{ner:[]},log})});
  validateResponse(input,empty);
  assert.equal(empty.execution.networkCalls,1);
  assert.equal(empty.entityReview,undefined);
  assert.deepEqual(empty.layers.ner.result.items,[]);
});

test("机构候选编号在缓存重用时保持位置，跨层补全不污染独立实体层", async () => {
  const cfg = { ...config(), maxOutputTokens: 8192 };
  const text = "🏷️青岚大学出版社办展。青岚大学出版社签约。";
  const input = request(text, ["ner", "events"]);
  const localNlp = { engine: "hanlp-portable-1.8.6", rows: [] };
  const first = await annotate(input, cfg, { localNlp, providerCall: async (_, source, tasks, context) => {
    assert.deepEqual(context.mentions, [
      ["青岚大学出版社", "ORGANIZATION", 0, 0],
      ["青岚大学出版社", "ORGANIZATION", 1, 0],
    ]);
    return { payload: { ner: [], events: [[1, "签约", { subject: [1] }]] }, log };
  } });
  const cached = { localNlp, providerCall: assert.fail };
  const warm = await annotate(input, cfg, cached);
  for (const result of [first, warm]) {
    validateResponse(input, result);
    assert.equal(result.status, "success");
    assert.deepEqual(result.layers.ner.result.items.map(item => item.spans[0].start), [2, 12]);
    assert.equal(result.layers.events.result.items[0].roles.subject[0].spans[0].start, 12);
  }
  assert.equal(warm.execution.networkCalls, 0);
  const independent = await annotate(request(text, ["ner"]), cfg, cached);
  assert.equal(independent.execution.networkCalls, 0);
  assert.deepEqual(independent.layers.ner.result.items, []);
});

test("one opted-in job repairs only an invalid POS layer and keeps the other ten layers", async () => {
  const cfg = config(), text = "林岚画花。";
  const input = request(text, ["segmentation","keywords","pos","ner","paragraphs","relations",
    "events","sentiment","intent","semantic","errors"]);
  const payload = {
    tokens: [["林岚"],["画"],["花"],["。"]],
    keywords: ["花"], ner: [["林岚","PERSON",0]],
    relations: [], events: [{sentenceIndex:0,label:"绘画",roles:{subject:["林岚"],object:["花"]}}],
    sentimentLabels: ["NEUTRAL"], intentLabels: ["INFORM"], semanticLabels: ["TOPIC"], errors: [],
  };
  const before = await annotate(input, cfg, {useCache:false, providerCall:async()=>({payload:structuredClone(payload),log})});
  assert.equal(before.status, "partialFailure");
  assert.equal(before.layers.pos.status, "failed");
  const calls = [], phases = [];
  const after = await annotate(input, cfg, {autoRepair:true, useCache:false,
    onProgress:e=>phases.push(e.phase),
    providerCall:async (_, source, tasks, context) => {
      calls.push(tasks.slice());
      assert.equal(source, text);
      assert.equal(context.jobId, input.requestId);
      if (calls.length === 1) return {payload:structuredClone(payload),log};
      assert.deepEqual(context.segmentation, ["林岚","画","花","。"]);
      return {payload:{posLabels:["PROPN","VERB","NOUN","PUNCT"]},log};
    },
  });
  assert.deepEqual(calls[1], ["pos"]);
  assert.equal(calls.length, 2);
  assert.ok(phases.includes("repair"));
  assert.equal(after.status, "success");
  assert.equal(after.execution.repairCalls, 1);
  assert.equal(after.execution.repairedChunkLayers, 1);
  assert.equal(after.execution.promptTokens, log.promptTokens * 2);
  assert.equal(after.layers.ner.result.items[0].spans[0].surfaceText, "林岚");
  assert.equal(after.layers.pos.result.dependencyResultId, after.layers.segmentation.result.resultId);
  validateResponse(input, after);
});

test("several concurrent failing chunks share ONE repair and keep strict coverage", async () => {
  const input = request(["甲","乙","丙"].map(block).join(""), ["ner","intent"]);
  const cfg = config(), calls = [];
  const result = await annotate(input, cfg, {autoRepair:true, useCache:false, concurrency:3,
    providerCall:async (_, text, tasks) => {
      calls.push([text, tasks.slice()]);
      await delay(2);
      return { payload: tasks.length === 1 ? {intentLabels:["OTHER"]} : {ner:[], intentLabels:[]}, log };
    },
  });
  assert.equal(calls.length, 4);
  assert.equal(calls.filter(([,tasks])=>tasks.length===1).length, 1);
  assert.equal(result.execution.repairCalls, 1);
  assert.equal(result.status, "partialFailure");
  assert.equal(result.layers.ner.status, "success");
  assert.equal(result.layers.intent.status, "failed");
  validateResponse(input, result);
});

test("do not replay an ambiguous charge, throttling, auth or a wide truncated envelope", async () => {
  const input = request("花开了。", ["keywords","ner","intent","sentiment","semantic"]);
  for (const code of ["providerTimeout","providerUnavailable","providerHttpError","providerAuthentication",
    "providerRateLimited","providerRefusal","incompleteCompletion","invalidJson"]) {
    const result = await annotate(input, config(), {autoRepair:true,useCache:false,
      providerCall:async()=>{ throw Object.assign(new Error(code),{code,log}); },
    });
    assert.equal(result.execution.networkCalls, 1, code);
    assert.equal(result.execution.repairCalls, 0, code);
    validateResponse(input, result);
  }
});

test("small malformed output gets one chance; bad source evidence does not become a success", async () => {
  const input = request("花开了。", ["ner"]);
  let calls = 0;
  const result = await annotate(input, config(), {autoRepair:true,useCache:false,
    providerCall:async()=> {
      if (++calls === 1) throw Object.assign(new Error("bad JSON"),{code:"invalidJson",log});
      return {payload:{ner:[["原文没有这个人","PERSON",0]]},log};
    },
  });
  assert.equal(calls, 2);
  assert.equal(result.execution.repairCalls, 1);
  assert.equal(result.execution.repairedChunkLayers, 0);
  assert.equal(result.layers.ner.status, "failed");
  validateResponse(input, result);
});

test("explicit retry and local paragraphs never inherit a repair budget", async () => {
  const cfg = config(), input = request("花开了。", ["ner"]);
  const providerCall = async()=>({payload:{},log});
  const prior = await annotate(input,cfg,{providerCall,useCache:false});
  const retry = await annotate(input,cfg,{previousResponse:prior,autoRepair:true,providerCall,useCache:false});
  assert.equal(retry.execution.networkCalls, 1);
  assert.equal(retry.execution.repairCalls, 0);
  const local = await annotate(request("花开了。",["paragraphs"]),null,{autoRepair:true,providerCall:assert.fail});
  assert.equal(local.execution.networkCalls, 0);
  assert.equal(local.status, "success");
});

test("numeric operating hours and weekday lists supply exact deterministic anchors",async()=>{
  const input={
    requestId:randomUUID(),revisionId:randomUUID(),
    text:"🚇工作日7-9时、17-19时开放，每周六、日在新馆办理。另一个无效写法是17-25时、19-17时和27:05-19时。",
    tasks:["ner"],
  };
  const cfg={id:"fixture",model:"fake",apiKey:"fixture",baseUrl:"https://example.org/v1",timeoutSeconds:20,maxOutputTokens:4096};
  const found=[];
  await annotate(input,cfg,{useCache:false,localNlp:{engine:"hanlp-portable-1.8.6",rows:[]},
    providerCall:async(_,__,___,context)=>{
      found.push(...(context.mentions??[]).filter(h=>h[1]==="TIME").map(h=>h[0]));
      return {payload:{ner:[]},log:{}};
    }});
  assert.deepEqual(found,["7-9时","17-19时","每周六、日"]);
});

test("an empty-evidence NER repair cannot erase grounded review rows or cache a failed layer", async () => {
  const cfg = config(), input = request("🙂林舟到站，阿禾接车。", ["ner", "keywords"]);
  const calls = [];
  const result = await annotate(input, cfg, { autoRepair: true, providerCall: async (_, source, tasks) => {
    calls.push([...tasks]);
    const badRow = ["不存在的人名", "PERSON", 0];
    const ner = calls.length === 1 ? [["林舟", "PERSON", 0], ["阿禾", "PERSON", 0], badRow] : [badRow];
    return { payload: { ner, keywords: ["接车"] }, log };
  } });
  validateResponse(input, result);
  assert.deepEqual(calls, [["keywords", "ner"], ["ner"]]);
  assert.equal(result.status, "partialFailure");
  assert.equal(result.layers.ner.result, null);
  assert.equal(result.execution.repairedChunkLayers, 0);
  assert.equal(result.layers.keywords.status, "success");
  assert.deepEqual(result.entityReview, { rejected: 1, rows: [
    { itemText: "林舟", label: "PERSON", occurrence: 0 },
    { itemText: "阿禾", label: "PERSON", occurrence: 0 },
  ] });
  const fixed = await annotate(input, cfg, { previousResponse: result, providerCall: async (_, source, tasks) => {
    assert.deepEqual(tasks, ["ner"]);
    return { payload: { ner: [["林舟", "PERSON", 0], ["阿禾", "PERSON", 0]] }, log };
  } });
  validateResponse(input, fixed);
  assert.equal(fixed.status, "success");
  assert.equal(fixed.execution.networkCalls, 1);
  assert.equal(fixed.entityReview, undefined);
  assert.deepEqual(fixed.layers.ner.result.items.map(item => item.spans[0].start), [1, 6]);
});

test("a later grounded but incomplete response replaces the old review without mixing attempts", async () => {
  const input = request("林舟到站，阿禾接车。", ["ner"]);
  let calls = 0;
  const result = await annotate(input, config(), { autoRepair: true, useCache: false,
    providerCall: async () => ({ payload: { ner: [
      [++calls === 1 ? "林舟" : "阿禾", "PERSON", 0], ["不存在的人名", "PERSON", 0],
    ] }, log }),
  });
  validateResponse(input, result);
  assert.equal(calls, 2);
  assert.equal(result.layers.ner.result, null);
  assert.deepEqual(result.entityReview, { rejected: 1, rows: [
    { itemText: "阿禾", label: "PERSON", occurrence: 0 },
  ] });
});

test("等价字形与重复关键词映射到同一词面，首次排名和原文位置可缓存复用", async () => {
  const cfg = config(), text = "🧭 Cafe\u0301建档。\r\nCafe\u0301复核。";
  const req = request(text, ["keywords", "ner"]);
  const first = await annotate(req, cfg, { providerCall: async () => ({
    payload: { keywords: ["Café", "Cafe\u0301", "复核", "复核"], ner: [] }, log,
  }) });
  const verify = result => {
    validateResponse(req, result);
    assert.equal(result.status, "success");
    assert.deepEqual(result.layers.keywords.result.items.map(i=>[i.itemText,i.rank,i.spans.map(s=>s.start)]),
      [["Cafe\u0301",1,[2,12]],["复核",2,[17]]]);
  };
  verify(first);
  assert.equal(first.execution.networkCalls, 1);
  const warm = await annotate(req, cfg, { providerCall: assert.fail });
  verify(warm);
  assert.equal(warm.execution.networkCalls, 0);
});

test("关键词保留确切字形；缺失、歧义字形和超量词条不报成功", async () => {
  const cases = [
    ["Café建档。Cafe\u0301复核。", ["Café"], [[0]]],
    ["Ａ区开展演练。", ["A区"], null],
    ["a\u0301\u0323建档。a\u0323\u0301复核。", ["ạ\u0301"], null],
    ["青竹入库。", [...Array(10).fill("青竹"), "不存在"], null],
  ];
  for (const [text, keywords, expected] of cases) {
    const req = request(text, ["keywords","ner"]);
    const result = await annotate(req, config(), { useCache:false, providerCall:async()=>({payload:{keywords,ner:[]},log}) });
    validateResponse(req,result);
    const layer = result.layers.keywords;
    if (expected) assert.deepEqual(layer.result.items.map(i=>i.spans.map(s=>s.start)),expected);
    else assert.equal(layer.result,null);
    assert.equal(result.layers.ner.status,"success");
  }
});

test("hybrid explicit empty keyword response preserves source-grounded local keywords and provenance", async () => {
  const req=request("量子纠错需要稳定测量。",["keywords"]);
  const nlp={engine:"hanlp-portable-1.8.6",keywords:["量子纠错","不存在"]};
  let calls=0, ranking=0;
  const result=await annotate(req,config(),{mode:"hybrid",localNlp:nlp,useCache:false,
    providerCall:async()=>{calls++;return {payload:{keywords:[]},log};},
    prepareKeywordFallback:async()=>{ranking++;throw Error("fixture sidecar unavailable");}
  });
  validateResponse(req,result);
  assert.deepEqual(result.layers.keywords.result.items.map(x=>[x.itemText,x.spans[0].start]),[["量子纠错",0]]);
  assert.equal(result.layers.keywords.attempts.at(-1).provider,"local");
  assert.deepEqual(result.execution.localFallbackLayers,["keywords"]);
  assert.equal(calls,1);
  assert.equal(ranking,1);
});
test("hybrid does not replace positive remote keywords, manufacture absent local keywords, or change model mode",async()=>{
  const req=request("量子纠错需要稳定测量。",["keywords"]);
  for(const [mode,keywords,local,want] of [
    ["hybrid",["稳定测量"],["量子纠错"],["稳定测量"]],
    ["hybrid",[],["不存在"],[]],
    ["model",[],["量子纠错"],[]]
  ]){
    const r=await annotate(req,config(),{mode,localNlp:{engine:"hanlp-portable-1.8.6",keywords:local},useCache:false,
      providerCall:async()=>({payload:{keywords},log})});
    validateResponse(req,r);
    assert.deepEqual(r.layers.keywords.result.items.map(x=>x.itemText),want);
    assert.notEqual(r.layers.keywords.attempts.at(-1).provider,"local");
  }
});

test("cached empty NER re-evaluates current Java evidence without caching the local result",async()=>{
  const input=request("李青寄信。",["ner"]), cfg=config();
  const localNlp={engine:"hanlp-portable-1.8.6",rows:[[0,2,"PERSON"]]};
  const cold=await annotate(input,cfg,{localNlp,providerCall:async()=>({payload:{ner:[]},log})});
  const warm=await annotate(input,cfg,{localNlp,providerCall:assert.fail});
  for(const result of [cold,warm]){
    validateResponse(input,result);
    assert.deepEqual(result.execution.localFallbackLayers,["ner"]);
    assert.deepEqual(result.layers.ner.result.items.map(i=>i.itemText),["李青"]);
  }
  assert.equal(warm.execution.networkCalls,0);
  const changed=await annotate(input,cfg,{localNlp:{...localNlp,rows:[]},
    providerCall:async()=>({payload:{ner:[]},log})});
  validateResponse(input,changed);
  assert.equal(changed.execution.networkCalls,1);
  assert.deepEqual(changed.layers.ner.result.items,[]);
  assert.equal(changed.execution.localFallbackLayers,undefined);
});
