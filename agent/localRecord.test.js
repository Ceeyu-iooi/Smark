import assert from "node:assert/strict";
import test from "node:test";
import { annotate } from "./agent.js";
import { validateResponse } from "./contract.js";

const config = { id: "fixture", apiKey: "offline", model: "fixture", baseUrl: "https://example.invalid/v1", timeoutSeconds: 10 };
const header = "⚖️民事判决书\r\n原告：赵某。被告：钱某。";
const record = header + "原告诉称，被告向原告借款3000元。经审理查明，被告向原告借款2000元，原告向被告支付500元。判决如下：驳回其他诉讼请求。";
const sparse = ["relations", "events"];
const six = [...sparse, "semantic", "intent", "sentiment", "errors"];

async function check(text, tasks, mode = "local", payload = {}, extra = {}) {
  const req = { mode, tasks, text, requestId: "offline", revisionId: "fixture" };
  const out = await annotate(req, mode === "local" ? null : config, {
    mode, useCache: false, providerCall: async () => ({ log: {}, payload: structuredClone(payload) }), ...extra,
  });
  validateResponse(req, out);
  if (mode === "local") assert.equal(out.execution.networkCalls, 0);
  return out;
}
const rows = (out, task) => out.layers[task].result.items;
const edges = out => rows(out, "relations").filter(row => row.label !== "诉讼身份");
const coords = (out, task) => rows(out, task).map(row => [row.label, row.spans]);

test("同句反向交易分开，诉称和查明不共用金额或角色位置", async () => {
  const out = await check(record, six);
  assert.deepEqual(edges(out).map(row => [row.label, row.subject.itemText, row.object.itemText]), [
    ["原告主张·借款", "被告", "原告"], ["法院查明·借款", "被告", "原告"], ["法院查明·支付", "原告", "被告"],
  ]);
  const events = rows(out, "events");
  for (const [i, amount] of ["3000元", "2000元", "500元"].entries()) {
    const row = events[i];
    assert.equal(row.roles.object.at(-1).itemText, amount);
    assert.deepEqual(row.roles.subject[0].spans, edges(out)[i].subject.spans);
    for (const ref of Object.values(row.roles).flat()) {
      const { start, end } = ref.spans[0];
      assert.ok(start >= row.spans[0].start && end <= row.spans[0].end);
      assert.equal(Array.from(record).slice(start, end).join(""), ref.itemText);
    }
  }
  assert.deepEqual(rows(out, "semantic").map(r => r.label),
    ["TOPIC", "OTHER", "OTHER", "TOPIC", "EXPLANATION", "CONCLUSION"]);
  assert.ok(rows(out, "sentiment").every(r => r.label === "NEUTRAL"));
  assert.ok(rows(out, "intent").every(r => r.label === "INFORM"));
  assert.deepEqual(rows(out, "errors"), []);
});

test("否认、条件、普通叙述和无法确定情感的内容不能靠文书标题通过", async () => {
  for (const clause of ["如果被告向原告支付500元", "被告未向原告支付500元", "被告否认向原告支付500元"]) {
    const out = await check(header + "经审理查明，" + clause + "。月光朦胧。", six);
    assert.equal(edges(out).length, 0);
    assert.ok(!out.layers.events.result?.items.some(item => item.label === "法院查明·支付"));
    for (const task of ["intent", "sentiment"]) assert.equal(out.layers[task].error.code, "localNoEvidence");
  }
});

test("独立的背景句不抹去完整交接事实，示例和引用不生成事实", async () => {
  const transfer = "李青已把文件交给王芳。";
  const out = await check("大厅已经开放。" + transfer, sparse);
  for (const task of sparse) assert.deepEqual(rows(out, task).map(r => r.itemText), [transfer]);
  for (const text of ["以下为演练样例。" + transfer, "他说：“" + transfer + "”"]) {
    const rejected = await check(text, sparse);
    for (const task of sparse) assert.equal(rejected.layers[task].error.code, "localNoEvidence");
  }
});

test("纠错按原位置给建议，跳过引用和正常词语", async () => {
  const out = await check("诉讼请求诉讼请求不成立。“诉讼请球”。诉讼请球。支付支付宝款项。", ["errors"]);
  assert.deepEqual(rows(out, "errors").map(r => [r.itemText, r.suggestion]),
    [["诉讼请求诉讼请求", "诉讼请求"], ["诉讼请球", "诉讼请求"]]);
});

test("已检查无疑点、完全不可检查和已有异常建议三者不能混同", async () => {
  const text = "晨雾漫过石桥，渔灯次第熄灭。";
  const hints = { localNlp: {engine:"hanlp-portable-1.8.6", rows:[]} };
  assert.deepEqual(rows(await check(text, ["errors"]), "errors"), []);
  for (const source of ["？！", "“诉讼请球”", "const s = '再接再励'"]) {
    const out = await check(source, ["errors"]);
    assert.equal(out.layers.errors.error.code, "localNoEvidence");
  }
  const missing = await check(text, ["errors"], "hybrid", {}, hints);
  assert.deepEqual(rows(missing,"errors"), []);
  assert.equal(missing.execution.localFallbackReasons.errors, "missingLayer");
  const bad = await check(text, ["errors"], "hybrid", {errors:[["虚构", "TYPO", 0]]}, hints);
  assert.equal(bad.status, "failed");
});

test("提出请求是程序事件，未发生的给付不作为已付，不挪用请求中的金额",async()=>{
  const statement = "赵某向本院提出诉讼请求：一、判令被告归还本金300元。二、本案诉讼费由被告承担。";
  const out = await check(header + statement, six);
  const filing = rows(out,"events").find(r => r.label === "诉讼程序·提出诉讼请求");
  assert.equal(filing.roles.subject[0].itemText,"赵某");
  assert.deepEqual(filing.roles.object.map(x=>x.itemText),["本院"]);
  assert.equal(filing.itemText,"赵某向本院提出诉讼请求");
  assert.deepEqual(rows(out,"intent").slice(-2).map(r=>r.label),["REQUEST","REQUEST"]);
  for(const prefix of ["如果", "赵某未", "据说", "“"]) {
    const changed=await check(header + prefix + statement, sparse);
    assert.ok(!changed.layers.events.result?.items.some(r=>r.label===filing.label));
  }
});

test("转述不知情、利率和拖延付款与明确情绪分开，缺证据不覆盖整篇",async()=>{
  const text=header+"被告辩称，借款时并不知情。双方约定逾期利率为日万分之三。原告多次催讨，被告拖延还款。";
  const out=await check(text,["sentiment","intent"]);
  assert.ok(rows(out,"sentiment").every(r=>r.label==="NEUTRAL"));
  assert.ok(rows(out,"intent").every(r=>r.label==="INFORM"));
  for(const ending of ["原告对拖延还款极其不满。","如果明天还款就好了。","月光朦胧。"]){
    const changed=await check(text+ending,["sentiment"]);
    assert.ok(!changed.layers.sentiment.result?.items.every(r=>r.label==="NEUTRAL"));
  }
});

test("上下文只补有动作依据的续句，驳回与撤回不变成请求",async()=>{
  const text=header+"原告诉称，借款已经到期。次日双方达成和解。原告撤回诉讼请求。";
  const out=await check(text,["sentiment","intent"]);
  assert.ok(rows(out,"intent").every(r=>r.label==="INFORM"));
  assert.ok(rows(out,"sentiment").every(r=>r.label==="NEUTRAL"));
  const doubtful=await check(text.replace("次日双方达成和解","次日星光闪烁"),["sentiment","intent"]);
  assert.equal(doubtful.status,"failed");
});

test("带独立标题的借据仍可逐句核对，标题不为未闭合引文或对话背书",async()=>{
  const text=header+"本院查明，钱某出具一份借条，该“借条”载明：“今借人民币八百元。借款人：钱某。”";
  for (const mode of ["local","hybrid"]) {
    const out=await check(text,["sentiment","intent"],mode);
    assert.ok(rows(out,"sentiment").every(r=>r.label==="NEUTRAL"));
    assert.ok(rows(out,"intent").every(r=>r.label==="INFORM"));
    for (const bad of [text.slice(0,-1), text.replace("载明","旁边的人说"), text.replace("今借","请归还")])
      assert.equal((await check(bad,["sentiment","intent"],mode)).status,"failed");
  }
});

test("混合首轮缺层、空层、错误位置均可保住独立验证的本地候选，重试只跑失败层", async () => {
  const local = await check(record, six);
  for (const payload of [{}, { events: [], relations: [] },
    { events: [[0, "支付", { subject: "缺失角色" }]], relations: [[0, "支付", "缺失角色", "另一个角色"]] }]) {
    const first = await check(record, six, "hybrid", payload);
    assert.equal(first.execution.networkCalls, 1);
    for (const task of six.filter(key => key !== "errors")) {
      assert.deepEqual(coords(first, task), coords(local, task));
      assert.ok(first.execution.localFallbackReasons[task]);
      assert.equal(first.layers[task].attempts.at(-1).model, "localRules");
    }
    const retry = await check(record, six, "hybrid", { errors: [] }, { previousResponse: first });
    for (const task of sparse) assert.deepEqual(retry.layers[task], first.layers[task]);
  }
});

test("跨块损坏时在整篇上重建，不按块重复、错位或增加模型调用", async () => {
  const local = await check(record, sparse);
  let calls = 0;
  const text = record + "庭审已经结束。".repeat(90);
  const out = await check(text, sparse, "hybrid", {}, { providerCall: async () =>
    ({ log: {}, payload: ++calls === 1 ? { events: [], relations: [] } : {} }) });
  assert.ok(calls > 1);
  assert.equal(out.execution.networkCalls, calls);
  assert.equal(out.execution.repairCalls, 0);
  for (const task of sparse) assert.deepEqual(coords(out, task), coords(local, task));
});

test("缺少引述前缀时仅按同位置、同方向唯一证据复核，禁止颠倒借款方向", async () => {
  const text = "原告：林某。被告：王某。原告诉称，被告向原告借款3000元。";
  const payload = { relations: [[2, "借款", "被告", "原告"]], events: [[2, "借款", { subject: "被告" }]] };
  const out = await check(text, sparse, "hybrid", payload);
  assert.equal(out.execution.localFallbackLayers, undefined);
  assert.deepEqual(edges(out).map(row => row.label), ["原告主张·借款"]);
  assert.deepEqual(rows(out, "events").map(row => row.label), ["原告主张·借款"]);
  const reversed = await check(text, ["relations"], "hybrid", { relations: [[2, "借款", "原告", "被告"]] });
  assert.equal(reversed.layers.relations.error.code, "conflictingSentenceAction");
});

test("混合空情感与错字可恢复，纯模型隔离，未命中本地规则不捏造结果", async () => {
  const before = await check("林晓喜欢阅读。", ["sentiment"], "hybrid", { sentiment: [] });
  assert.equal(rows(before, "sentiment")[0].label, "POSITIVE");
  const typo = await check("诉讼请球。", ["errors"], "hybrid", { errors: [] });
  assert.equal(rows(typo, "errors")[0].suggestion, "诉讼请求");
  const model = await check(record, sparse, "model");
  const unknown = await check("？！", six, "hybrid");
  assert.equal(model.status, "failed");
  assert.equal(unknown.status, "failed");
});

test("独立分块里的否定动作不得抹去前文关系，也不得以正向关系回填", async () => {
  const text = record + "庭审已经结束。".repeat(90) + "被告向原告尚未支付500元。";
  const out = await check(text, ["relations"], "hybrid", {}, {
    providerCall: async (_, fragment, tasks, { sentences }) => {
      const sentence = sentences.findIndex(line => line.includes("尚未支付"));
      return { log: {}, payload: { relations: sentence < 0 ? [] : [[sentence, "支付", "被告", "原告"]] } };
    },
  });
  assert.ok(out.execution.chunks > 1);
  assert.equal(out.execution.localFallbackReasons.relations, "negatedRelation");
  assert.deepEqual(edges(out).map(r => r.label), ["原告主张·借款", "法院查明·借款", "法院查明·支付"]);
  assert.ok(!rows(out, "relations").some(r => r.itemText.includes("尚未")));
});

test("金额分组与条件从句不会串成另一笔交易", async () => {
  const grouped = await check(header + "经审理查明，被告向原告借款3,200元。", sparse);
  assert.equal(edges(grouped).length, 1);
  assert.equal(rows(grouped, "events")[0].roles.object.at(-1).itemText, "3,200元");
  for (const text of ["被告向原告借款3.2.4元。", "如果被告向原告借款100元，原告向被告支付500元。"]) {
    const out = await check(header + "经审理查明，" + text, sparse);
    assert.equal(edges(out).length, 0);
  }
});
