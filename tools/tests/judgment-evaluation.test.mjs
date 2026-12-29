import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import cases from "./fixtures/judgment-evaluation.json" with { type: "json" };
import { annotate } from "../../agent/agent.js";
import { validateResponse } from "../../agent/contract.js";
import { quotedSource } from "../../agent/judgmentSources.js";
import { directedRelationships, judgmentIndex, judgmentLink, relationshipGraph } from "../../frontend/src/graphPresentation.js";

// 仅使用原创合成文本；不给本地候选或模拟模型提供预期答案。
const localNlp = { engine: "hanlp-portable-1.8.6", tokens: [], keywords: [], rows: [] };
const config = { id: "fixture", apiKey: "unused", model: "fixture", baseUrl: "https://example.invalid/v1", timeoutSeconds: 10 };
const civil = cases.find(item => item.id === "civil");
const tasksUnderTest = ["ner", "relations", "events"];
const requestFor = (text, mode, tasks = tasksUnderTest) => ({
  requestId: "judgment-replay", revisionId: "synthetic", text, mode, tasks,
});

async function replay(request, payload = { ner: [], relations: [], events: [] }) {
  const response = await annotate(request, config, {
    mode: request.mode, useCache: false, localNlp,
    providerCall: async () => ({ payload: structuredClone(payload), log: {} }),
  });
  validateResponse(request, response);
  return response;
}

// 样例按原文顺序登记身份。同名的两名当事人也要分别定位，而非取第一次出现。
function expectedParties({ text, parties }) {
  let cursor = 0;
  const position = index => Array.from(text.slice(0, index)).length;
  return parties.map(([role, name, label = "PERSON"]) => {
    const index = text.indexOf(name, cursor);
    const title = text.lastIndexOf(role, index);
    assert.ok(index >= cursor && title >= 0, "样例必须标明姓名和身份");
    cursor = index + name.length;
    return { role, name, label, start: position(index), title: position(title) };
  });
}

function checkNames(items, expected) {
  for (const { name, label, start } of expected) {
    const end = start + Array.from(name).length;
    const overlaps = items.filter(item => item.spans.some(s => s.start < end && s.end > start));
    assert.deepEqual(overlaps.map(item => [item.itemText, item.label, item.spans]),
      [[name, label, [{ start, end, surfaceText: name }]]], "姓名不能带称谓、截短、重叠或错位");
  }
}

function checkEvidence(item) {
  const roles = item.roles ? Object.values(item.roles).flat() : [item.subject, item.object];
  for (const role of roles) for (const { start, end } of role.spans)
    assert.ok(item.spans.some(s => s.start <= start && end <= s.end), "不能从别句借用同名角色");
}

for (const fixture of cases) test("司法离线回放：" + fixture.name, async () => {
  const response = await replay(requestFor(fixture.text, "hybrid"));
  assert.equal(response.status, "success");
  const [names, relations, events] = tasksUnderTest.map(key => response.layers[key].result.items);
  const expected = expectedParties(fixture);
  checkNames(names, expected);
  const identities = relations.filter(item => item.label === "诉讼身份");
  assert.deepEqual(identities.map(({ subject, object }) => ({
    name: subject.itemText, start: subject.spans[0].start, role: object.itemText, title: object.spans[0].start,
  })).sort((a, b) => a.start - b.start), expected.map(({ name, start, role, title }) => ({ name, start, role, title })));
  for (const item of [...relations, ...events]) checkEvidence(item);

  // 不仅检查命中，还要拦住额外的指控、颠倒的方向，以及普通文本中的误报。
  const edges = relations.filter(item => item.label !== "诉讼身份");
  assert.deepEqual(edges.map(item => item.label).sort(), (fixture.relations ?? []).map(([label]) => label).sort());
  for (const [label, subject, object, cue] of fixture.relations ?? [])
    assert.ok(edges.some(item => item.label === label && item.subject.itemText === subject &&
      item.object.itemText === object && item.itemText.includes(cue)), label);
  assert.deepEqual(events.map(item => item.label).sort(), (fixture.events ?? []).map(([label]) => label).sort());
  for (const [label, cue] of fixture.events ?? [])
    assert.ok(events.some(item => item.label === label && item.itemText.includes(cue)), label);
});

test("本地档走 Java 使用的 Node 桥：按原文识别司法关系和事件且不外发", () => {
  const request = requestFor(civil.text, "local");
  const proc = spawnSync(process.execPath, [fileURLToPath(new URL("../../agent/bridge.mjs", import.meta.url))], {
    input: JSON.stringify({ action: "annotate", request, localNlp, remoteConsent: false }),
    encoding: "utf8", timeout: 15000, env: { ...process.env, SEMANOTE_UIE_HINTS: "0" },
  });
  assert.equal(proc.status, 0, proc.stderr);
  const response = JSON.parse(proc.stdout);
  validateResponse(request, response);
  assert.equal(response.execution.networkCalls, 0);
  checkNames(response.layers.ner.result.items, expectedParties(civil));
  for (const task of ["relations", "events"]) {
    const rows = response.layers[task].result.items;
    assert.equal(response.layers[task].attempts.at(-1).model, "localRules");
    for (const row of rows) checkEvidence(row);
    assert.deepEqual(rows.filter(row => row.label !== "诉讼身份").map(row => row.label).sort(),
      civil[task].map(([label]) => label).sort());
  }
});

test("纯模型档不把本地补漏当成模型输出", async () => {
  const response = await replay(requestFor(civil.text, "model"));
  for (const task of tasksUnderTest) assert.deepEqual(response.layers[task].result.items, []);
});

test("混合缺层使用独立校验的本地结果并记录来源，纯模型缺层仍然失败", async () => {
  const response = await replay(requestFor(civil.text, "hybrid"), { ner: [] });
  const isolated = await replay(requestFor(civil.text, "model"), { ner: [] });
  for (const task of ["relations", "events"]) {
    assert.equal(isolated.layers[task].status, "failed");
    assert.equal(isolated.layers[task].result, null);
    assert.equal(response.execution.localFallbackReasons[task], "missingLayer");
    assert.equal(response.layers[task].attempts.at(-1).provider, "local");
    assert.ok(response.layers[task].result.items.length > 0);
    for (const row of response.layers[task].result.items) checkEvidence(row);
  }
  checkNames(response.layers.ner.result.items, expectedParties(civil));
});

test("两种远程模式均不得把同句指控接受为法院认定或定罪", async () => {
  const { text } = cases.find(item => item.id === "criminal");
  for (const mode of ["hybrid", "model"]) {
    const response = await replay(requestFor(text, mode), {
      ner: [["周某甲", "PERSON", 1, 0]],
      relations: [[4, "法院认定·收取", "周某甲", "孟某乙"]],
      events: [[4, "裁判结果·定罪", { subject: ["周某甲"] }]],
    });
    assert.equal(response.layers.ner.status, "success");
    for (const task of ["relations", "events"]) {
      const items = response.layers[task].result?.items ?? [];
      assert.ok(!items.some(item => /法院认定·收取|定罪/u.test(item.label)), mode + " " + task);
    }
  }
});

test("单选某层不要求同时勾选其他层，不能顺带生成未选结果", async () => {
  for (const task of tasksUnderTest) {
    const response = await replay(requestFor(civil.text, "hybrid", [task]));
    assert.equal(response.status, "success");
    assert.ok(response.layers[task].result.items.length > 0, task);
    for (const other of tasksUnderTest.filter(key => key !== task)) {
      assert.equal(response.layers[other].status, "notRequested");
      assert.equal(response.layers[other].result, null);
    }
  }
});

// 引述短语不是训练样例的原句。分类器不应自行授予“法院查明”或“裁判结果”。
test("引述来源分类：变体可区分，否认、撤回及法院表述不强行归类", () => {
  for (const [cue, expected] of [
    ["原告在庭审中主张", "原告主张"], ["被告当庭答辩称", "被告抗辩"],
    ["公诉机关向法院指控", "公诉指控"], ["其辩护人当庭提出", "辩护意见"],
    ["上诉人据此请求", "上诉请求"], ["根据借据载明", "举证材料"],
  ]) assert.equal(quotedSource(cue)?.label, expected, cue);
  for (const cue of ["被告并未提出抗辩", "被告人否认指控", "原告撤回诉讼请求", "经审理查明", "判决如下"])
    assert.equal(quotedSource(cue), undefined, cue);
});

test("称谓后面的程序动作、态度和状语不是人名", async () => {
  const text = "民事裁定书\n原告当庭陈述。被告口头辩称，双方已和解。原告撤诉。被告无异议。";
  const { layers } = await replay(requestFor(text, "hybrid"));
  assert.deepEqual(layers.ner.result.items.filter(item => item.label === "PERSON"), []);
  assert.deepEqual(layers.relations.result.items.filter(item => item.label === "诉讼身份"), []);
});

test("只在文书明确写出原审身份时并列保留，不把代理人当成当事人", async () => {
  const text = "民事判决书\n上诉人（原审被告）：黎×。被上诉人（原审原告）：鲁××。委托诉讼代理人：苏曦。";
  const { layers } = await replay(requestFor(text, "hybrid"));
  const persons = layers.ner.result.items.filter(item => item.label === "PERSON");
  assert.deepEqual(persons.map(item => item.itemText).sort(), ["黎×", "鲁××", "苏曦"].sort());
  const edges = layers.relations.result.items.filter(item => item.label === "诉讼身份");
  assert.deepEqual(edges.map(item => item.subject.itemText + ":" + item.object.itemText).sort(),
    ["黎×:上诉人", "黎×:原审被告", "鲁××:被上诉人", "鲁××:原审原告"].sort());
});

test("同一句各方说法和下一段编号判项按证据分别定位", async () => {
  const text = "民事判决书\n原告：林荫。被告：柳水。" +
    "原告诉称，柳水向林荫借款7000元，被告辩称，柳水向林荫借款5000元，经审理查明，柳水于2025年10月5日向林荫借款4000元。" +
    "判决如下：\n一、柳水向林荫支付4000元；\r\n二、驳回林荫的其他诉讼请求。";
  const { layers } = await replay(requestFor(text, "hybrid"));
  const items = layers.events.result.items;
  assert.deepEqual(items.map(item => [item.label,
    item.roles.subject?.map(role => role.itemText) ?? [], item.roles.object?.map(role => role.itemText) ?? [],
    item.roles.time?.map(role => role.itemText) ?? [],
  ]), [
    ["原告主张·借款", ["柳水"], ["林荫", "7000元"], []],
    ["被告抗辩·借款", ["柳水"], ["林荫", "5000元"], []],
    ["法院查明·借款", ["柳水"], ["林荫", "4000元"], ["2025年10月5日"]],
    ["裁判结果·支付", ["柳水"], ["林荫", "4000元"], []],
    ["裁判结果·驳回", [], ["林荫"], []],
  ]);
  for (const item of items) checkEvidence(item);
});

test("假设、证据无法认定和无须付款不能当成法院确认的借款或支付", async () => {
  const text = "民事判决书\n原告：林荫。被告：柳水。" +
    "本院认为，不能认定柳水向林荫借款5000元。本院认为，若柳水向林荫支付300元，则双方债务消灭。" +
    "本院认为，柳水无须向林荫支付500元。";
  const { layers } = await replay(requestFor(text, "hybrid"));
  for (const task of ["relations", "events"]) {
    const labels = layers[task].result.items.map(item => item.label);
    assert.deepEqual(labels.filter(label => /·(?:支付|借款)$/u.test(label)), []);
  }
});

test("同阶段保留有依据的方向，过滤颠倒的角色、风险评分和无依据的罪名", async () => {
  const { text } = cases.find(item => item.id === "criminal");
  for (const mode of ["hybrid", "model"]) {
    const { layers } = await replay(requestFor(text, mode), {
      ner: [],
      relations: [[4, "公诉指控·收取", "周某甲", "孟某乙"], [4, "公诉指控·收取", "孟某乙", "周某甲"]],
      events: [
        [4, "公诉指控·收取", { subject: ["周某甲"], object: ["孟某乙"] }],
        [4, "公诉指控·收取", { subject: ["孟某乙"], object: ["周某甲"] }],
        [4, "公诉指控·风险评分99", { subject: ["周某甲"] }],
        [4, "诈骗", { subject: ["周某甲"] }],
      ],
    });
    const edges = layers.relations.result.items.filter(item => item.label !== "诉讼身份");
    assert.deepEqual(edges.map(item => [item.subject.itemText, item.object.itemText]), [["周某甲", "孟某乙"]]);
    const allegations = layers.events.result.items.filter(item => item.itemText.includes("收取300元"));
    assert.deepEqual(allegations.map(item => [item.label, item.roles.subject?.[0]?.itemText]),
      [["公诉指控·收取", "周某甲"]]);
  }
});

test("工作台汇总同向关系时，主张、查明和判项三条原文仍可分别追溯", async () => {
  const { layers } = await replay(requestFor(civil.text, "hybrid"));
  const graph = relationshipGraph(layers.relations.result.items, layers.ner.result.items, civil.text);
  const byId = judgmentIndex(graph.edges, "relations").byId;
  const links = directedRelationships(graph.edges);
  const edge = links.find(link => link.subject.itemText === "顾川" && link.object.itemText === "乔岚");
  assert.deepEqual(edge.records.map(row => byId.get(row.itemId).name), ["原告主张", "法院查明", "裁判结果"]);
  assert.deepEqual(judgmentLink(edge, byId).badges.map(badge => badge.label), civil.relations.map(([label]) => label));
  assert.equal(judgmentIndex(layers.events.result.items, "events").byId.size, civil.events.length);
});
