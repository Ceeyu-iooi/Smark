import assert from "node:assert/strict";
import test from "node:test";
import { annotate } from "./agent.js";
import { validateResponse } from "./contract.js";
import { speechEvidence } from "./speechEvidence.js";

const header = "原告：顾某。被告：江某。";
const config = { id: "test", apiKey: "unused", model: "test", baseUrl: "https://example.invalid/v1", timeoutSeconds: 10 };
async function run(text, payload, mode = "hybrid") {
  const req = { text, requestId: "quality", revisionId: "synthetic", tasks: Object.keys(payload), mode };
  const result = await annotate(req, config, {
    mode, useCache: false, autoRepair: false,
    providerCall: async () => ({ payload: structuredClone(payload), log: {} }),
  });
  validateResponse(req, result);
  assert.equal(result.execution.networkCalls, mode === "local" ? 0 : 1);
  return result;
}
const rows = (out, task) => out.layers[task].result.items;
const business = out => rows(out, "relations").filter(r => r.label !== "诉讼身份");
const eventKeys = out => rows(out, "events").map(e => [
  e.label, e.roles.subject?.[0]?.itemText, ...(e.roles.object ?? []).map(r => r.itemText),
]);

test("合并整句和分句证据，同一笔只出现一次且金额不跨动作", async () => {
  const out = await run(header + "经审理查明，被告向原告借款1200元，原告向被告汇款200元。", {
    events: [[2, "法院查明·借款", { subject: "被告", object: "原告" }],
      [2, "法院查明·汇款", { subject: "原告", object: "被告" }]],
  });
  assert.equal(out.execution.localFallbackLayers, undefined);
  assert.deepEqual(eventKeys(out), [
    ["法院查明·借款", "被告", "原告", "1200元"], ["法院查明·汇款", "原告", "被告", "200元"],
  ]);
  for (const e of rows(out, "events")) for (const role of Object.values(e.roles).flat())
    assert.ok(role.spans.every(s => e.spans[0].start <= s.start && s.end <= e.spans[0].end));
});

test("收款人夹在动词和金额之间，保留千分位、小数与日期", async () => {
  const text = header + "原告诉称，顾某借给江某4,800.50元。经审理查明，2024年5月7日江某支付给顾某50元。";
  const out = await run(text, { events: [], relations: [] }, "local");
  assert.deepEqual(eventKeys(out), [
    ["原告主张·出借", "顾某", "江某", "4,800.50元"], ["法院查明·支付", "江某", "顾某", "50元"],
  ]);
  assert.equal(rows(out, "events")[1].roles.time[0].itemText, "2024年5月7日");
  assert.equal(business(out).length, 2);
});

test("否定事实只记事件，判令支付只记为裁判结果，不转成已支付", async () => {
  const out = await run(header + "经审理查明，江某尚未向顾某支付70元。判决如下：江某应向顾某支付70元。", {
    relations: [[2, "未支付", "江某", "顾某"], [3, "判令支付", "江某", "顾某"]],
    events: [[2, "未支付", { subject: "江某", object: "顾某" }], [3, "支付", { subject: "江某" }]],
  });
  assert.deepEqual(eventKeys(out), [
    ["法院查明·未支付", "江某", "顾某", "70元"], ["裁判结果·支付", "江某", "顾某", "70元"],
  ]);
  assert.deepEqual(business(out).map(r => r.label), ["裁判结果·支付"]);
  for (const label of ["判令支付", "裁判结果·支付", "法院查明·已支付"]) {
    const bad = await run(header + "经审理查明，江某向顾某支付70元。", { relations: [[2, label, "江某", "顾某"]] });
    assert.equal(bad.layers.relations.error.code, "unsupportedJudgmentAssertion");
  }
});

test("承诺与转述各有说话人，承诺的动作不能当成已经履行", async () => {
  const text = "我保证明天归还样机。对方承诺周一提交记录。系统已记录两次故障。";
  const payload = { events: [[0, "归还", { subject: "我", object: "样机" }]],
    relations: [[1, "提交", "对方", "记录"]],
    sentiment: [[0, "NEUTRAL"], [1, "NEUTRAL"], [2, "NEGATIVE"]],
    intent: [[0, "PROMISE"], [1, "PROMISE"], [2, "INFORM"]] };
  const out = await run(text, payload);
  assert.deepEqual(rows(out, "intent").map(r => r.label), ["PROMISE", "INFORM", "INFORM"]);
  assert.deepEqual(rows(out, "sentiment").map(r => r.label), Array(3).fill("NEUTRAL"));
  assert.equal(out.execution.discardedProspectiveAssertions, 2);
  assert.deepEqual(out.execution.speechCorrections, { intent: 1, sentiment: 1 });
  const isolated = await run(text, payload, "model");
  assert.equal(rows(isolated, "intent")[1].label, "PROMISE");
  assert.equal(rows(isolated, "sentiment")[2].label, "NEGATIVE");
});

test("主观评价不降为中性；引号、假设、否定和不同说话人不能强制覆盖", async () => {
  const out = await run("我并不喜欢这次改动。麻烦您提供记录。收到回执，我非常高兴。",
    { sentiment: [], intent: [] }, "local");
  assert.deepEqual(rows(out, "intent").map(r => r.label), ["INFORM", "REQUEST", "INFORM"]);
  assert.deepEqual(rows(out, "sentiment").map(r => r.label), ["NEGATIVE", "NEUTRAL", "POSITIVE"]);
  for (const text of ["他说：“我保证提交”。", "如果对方承诺退款。", "我承诺不再提交。", "对方承诺退款让我很失望。", "我保证金已经退款。"])
    assert.equal(speechEvidence(text), null);
});

test("模型把金额塞进时间：只按同一出现金额复核，仍保留真正交易日期", async () => {
  const out = await run(header + "判决如下：江某应向顾某支付460元。", {
    events: [[2, "应支付", { subject: "江某", object: "顾某", time: "460元" }]],
    relations: [[2, "应支付", "江某", "顾某"]],
  });
  assert.deepEqual(eventKeys(out), [["裁判结果·支付", "江某", "顾某", "460元"]]);
  assert.equal(rows(out, "events")[0].roles.time, undefined);
  assert.equal(business(out)[0].label, "裁判结果·支付");
  assert.equal(out.execution.localFallbackLayers, undefined);
  const wrong = await run(header + "经审理查明，江某向顾某支付460元。", {
    events: [[2, "应支付", { subject: "江某", object: "顾某" }]],
  });
  assert.equal(wrong.layers.events.error.code, "unsupportedJudgmentAssertion");
});

test("引述的假设不产生交易，共同到场只记一次，不生成双方关系", async () => {
  const out = await run(header + "原告诉称，如果顾某向江某汇款100元，江某就向顾某返还钥匙。经审理查明，顾某和江某均到场。", {
    relations: [[2, "汇款", "顾某", "江某"]],
    events: [[2, "原告主张·汇款", { subject: "顾某", object: "江某" }],
      [3, "法院查明·到场", { subject: ["顾某", "江某"] }]],
  });
  assert.equal(out.execution.discardedConditionalAssertions, 2);
  assert.deepEqual(business(out), []);
  assert.deepEqual(rows(out, "events").map(r => r.label), ["法院查明·到场"]);
  assert.deepEqual(rows(out, "events")[0].roles.subject.map(r => r.itemText), ["顾某", "江某"]);
});

test("借据跨句引文有明确来源才覆盖，位置保留原始引号和换行", async () => {
  const text = header + "原告诉称，江某出具借条，内容如下：“今借人民币180元。\r\n借款人江某。2024年6月2日。”";
  const out = await run(text, { intent: [], sentiment: [] }, "local");
  for (const task of ["intent", "sentiment"]) {
    assert.ok(rows(out, task).every(r => r.label === (task === "intent" ? "INFORM" : "NEUTRAL")));
    for (const r of rows(out, task)) {
      const [span] = r.spans;
      assert.equal(Array.from(text).slice(span.start, span.end).join(""), r.itemText);
    }
  }
  for (const changed of [text.replace("180元", "180元，我很失望"), text.replace("”", ""),
    text.replace("今借", "请归还"), text.replace("出具借条，内容如下", "在走廊说")]) {
    const result = await run(changed, { sentiment: [] }, "local");
    assert.equal(result.layers.sentiment.status, "failed");
  }
});

test("明确表达的情感和指令分别判定，不把抱怨当普通请求", async () => {
  const rowsToCheck = [
    ["这份设计非常出色。", "POSITIVE", "INFORM"],
    ["我对这项决定并不赞同。", "NEGATIVE", "INFORM"],
    ["请核实这个令人失望的结果。", "NEGATIVE", "REQUEST"],
    ["你们必须立即停止操作。", "NEUTRAL", "COMMAND"],
    ["我会尽快提交凭证。", "NEUTRAL", "PROMISE"],
    ["申请哪天生效？", "NEUTRAL", "QUESTION"],
    ["谢谢您。", "POSITIVE", "OTHER"],
  ];
  const out = await run(rowsToCheck.map(r => r[0]).join(""), { intent: [], sentiment: [] }, "local");
  for (const [index, task] of [[1, "sentiment"], [2, "intent"]])
    assert.deepEqual(rows(out, task).map(r => r.label), rowsToCheck.map(r => r[index]));
  const hybrid = await run("请处理这份令人恼火的答复。", { sentiment: [[0, "NEGATIVE"]] });
  assert.equal(rows(hybrid, "sentiment")[0].label, "NEGATIVE");
});
