import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve("profile/verification/bugfix-regressions");
await mkdir(root, { recursive: true });
const dir = await mkdtemp(resolve(root, "run-"));
process.env.SEMANOTE_RUNTIME_ROOT = dir;
after(() => rm(dir, { recursive: true }));

const { annotate, paragraphs } = await import("./agent.js");
const { validateResponse, convertItems } = await import("./contract.js");
const { assertions, enrichEntities } = await import("./taxonomy.js");
const { localSixItems } = await import("./localSixLayers.js");
const { groundEntities } = await import("./modelOutput.js");
const { main: cliMain } = await import("./cli.mjs");
const { assembleNonSpeechDraft } = await import("./partialNonSpeech.js");
const { buildMentions, localSentenceMentions } = await import("./hybrid.js");
const { review: reviewChat } = await import("./chatReview.js");
const { requestedLayers } = await import("./chatCommands.js");
const { appGuide } = await import("./appGuide.js");
const { assist } = await import("./assistant.js");
const { readCompletion } = await import("./chatStream.js");

test("跨模式或跨供应商词性重试不会污染主缓存的 segmentation，且失败重试不破坏主缓存", async () => {
  const text = "研发团队发布新工具。";
  const segA = ["研发", "团队", "发布", "新", "工具", "。"];
  const segB = ["研发团队", "发布", "新工具", "。"];
  const posB = ["NOUN", "VERB", "NOUN", "PUNCT"];
  const providerA = {
    id: "provider_a",
    model: "model-a",
    baseUrl: "https://example.org/a",
    apiKey: randomUUID(),
    timeoutSeconds: 10,
  };
  const providerB = {
    id: "provider_b",
    model: "model-b",
    baseUrl: "https://example.org/b",
    apiKey: randomUUID(),
    timeoutSeconds: 10,
  };
  const request = { requestId: randomUUID(), revisionId: randomUUID(), text, tasks: ["pos"] };

  // Provider A caches segA + posA
  const firstA = await annotate(request, providerA, {
    mode: "model",
    providerCall: async () => ({
      payload: {
        tokens: [
          ["研发", "NOUN"],
          ["团队", "NOUN"],
          ["发布", "VERB"],
          ["新", "ADJ"],
          ["工具", "NOUN"],
          ["。", "PUNCT"],
        ],
      },
      log: {},
    }),
  });
  validateResponse({ ...request, mode: "model" }, firstA);
  assert.equal(firstA.layers.pos.status, "success");

  // Provider B produces segB with failed POS (no cache)
  const failedB = await annotate(request, providerB, {
    mode: "hybrid",
    useCache: false,
    providerCall: async () => ({ payload: { segmentation: segB }, log: {} }),
  });
  assert.equal(failedB.layers.segmentation.status, "success");
  assert.equal(failedB.layers.pos.status, "failed");

  // Retry failedB (segB) under Provider A in model mode: must isolate POS cache and not overwrite segA
  const crossRetry = await annotate(request, providerA, {
    mode: "model",
    previousResponse: failedB,
    providerCall: async () => ({ payload: { posLabels: posB }, log: {} }),
  });
  assert.equal(crossRetry.layers.pos.status, "success");
  assert.deepEqual(crossRetry.layers.segmentation.result.items.map((i) => i.itemText), segB);

  // Fresh model call on Provider A must still hit its original segA + posA cache with 0 network calls
  let calls = 0;
  const freshA = await annotate(request, providerA, {
    mode: "model",
    providerCall: async () => {
      calls++;
      return { payload: {}, log: {} };
    },
  });
  assert.equal(calls, 0);
  assert.deepEqual(freshA.layers.segmentation.result.items.map((i) => i.itemText), segA);

  // Failed POS retry with segC against Provider A must not delete Provider A's cached posA
  const segC = ["研发", "团队", "发布", "新工具", "。"];
  const failedC = await annotate(request, providerB, {
    mode: "hybrid",
    useCache: false,
    providerCall: async () => ({ payload: { segmentation: segC }, log: {} }),
  });
  const badRetry = await annotate(request, providerA, {
    mode: "model",
    previousResponse: failedC,
    providerCall: async () => ({ payload: { posLabels: ["BAD"] }, log: {} }),
  });
  assert.equal(badRetry.layers.pos.status, "failed");

  // Primary Provider A cache must remain intact
  calls = 0;
  const afterFailA = await annotate(request, providerA, {
    mode: "model",
    providerCall: async () => {
      calls++;
      return { payload: {}, log: {} };
    },
  });
  assert.equal(calls, 0);
  assert.equal(afterFailA.layers.pos.status, "success");
  assert.deepEqual(afterFailA.layers.segmentation.result.items.map((i) => i.itemText), segA);
});

test("taxonomy.assertions 不拼造越过状语的主语，也不因空白角色导致 localSixItems 崩溃", () => {
  const cases = [
    "张三在北京，与李四创办了腾讯公司。",
    "张三因市场变化，于上海创办了新公司。",
    "2024年， 创办了公司。",
    "张三在  ，创办了公司。",
  ];
  for (const text of cases) {
    assert.doesNotThrow(() => assertions("relations", text));
    assert.doesNotThrow(() => assertions("events", text));
    for (const task of ["relations", "events"]) {
      try {
        localSixItems(task, text, { localOnly: true, rows: [], tokens: [] }, null, true);
      } catch (error) {
        assert.equal(error.code, "localNoEvidence");
      }
    }
  }
});

test("标题内时间不被 enrichEntities 恢复，非法月份与时钟不标为 TIME", async () => {
  const titleCases = [
    "书名为“关于2024年3月的纪要”，记录会议。",
    "篇名：〈2024年3月纪要〉。",
    '书名为"2024年3月纪要"。',
    "书名为“明天上午9点”发布。",
  ];
  for (const text of titleCases) {
    const out = await annotate(
      { requestId: randomUUID(), revisionId: randomUUID(), text, tasks: ["ner"], mode: "local" },
      null,
      { mode: "local", localNlp: { engine: "hanlp-portable-1.8.6", stages: { rows: "ready" }, rows: [], tokens: [] } },
    );
    const times = (out.layers.ner.result?.items || []).filter((r) => r.label === "TIME");
    assert.deepEqual(times, [], `Unexpected TIME in: ${text}`);
  }
  const invalidTimes = enrichEntities("记录2024年99月、2024年00月与上午999点99分。", []);
  assert.deepEqual(invalidTimes.filter((r) => r.label === "TIME"), []);
});

test("echoedMention 对补充平面汉字按 Unicode 码点计算右边界", () => {
  const sentence = "\u{20000}某12借款";
  const sentences = [{ itemText: sentence, spans: [{ start: 0, end: Array.from(sentence).length }] }];
  const hints = [{ id: 0, row: ["\u{20000}某", "PERSON", 0, 0] }];
  const grounded = groundEntities([[0, "\u{20000}某1", "PERSON", 0, 0]], sentence, sentences, hints);
  assert.equal(grounded.error, "invalidEntityShape");
});

test("paragraphs 在法律文书冒号/逗号后带空格时不产生以空白开头的非首段", () => {
  const text = "诉讼请求： 1、判令被告还款。本院认为：   原告：张三。";
  const items = paragraphs(text);
  assert.equal(items.map((i) => i.itemText).join(""), text);
  for (let i = 1; i < items.length; i++) {
    assert.equal(/^\s/u.test(items[i].itemText), false, `Leading whitespace in paragraph ${i}: ${JSON.stringify(items[i].itemText)}`);
  }
});

test("paragraphs 伴随远程任务时仍记录为 local / localParagraphs 来源", async () => {
  const config = {
    id: "deepseek",
    model: "deepseek-chat",
    baseUrl: "https://example.org/v1",
    apiKey: randomUUID(),
    timeoutSeconds: 10,
  };
  const out = await annotate(
    { requestId: randomUUID(), revisionId: randomUUID(), text: "示例短句。", tasks: ["keywords", "paragraphs"] },
    config,
    {
      useCache: false,
      providerCall: async () => ({
        payload: { keywords: ["示例"] },
        log: { resolvedModel: "deepseek-chat-v3", providerRequestId: "req-123" },
      }),
    },
  );
  const attempt = out.layers.paragraphs.attempts[0];
  assert.equal(attempt.provider, "local");
  assert.equal(attempt.model, "localParagraphs");
  assert.equal(attempt.resolvedModel, null);
  assert.equal(attempt.providerRequestId, null);
});

test("cli.mjs 透传 request.mode=local 且无需 --consent 或远程配置", async () => {
  const inPath = resolve(dir, "local-req.json");
  const outPath = resolve(dir, "local-out.json");
  await writeFile(
    inPath,
    JSON.stringify({
      requestId: randomUUID(),
      revisionId: randomUUID(),
      text: "张某在武汉参加会议。",
      tasks: ["paragraphs"],
      mode: "local",
    }),
  );
  const result = await cliMain(["--input", inPath, "--output", outPath]);
  assert.equal(result.execution.mode, "local");
  assert.equal(result.execution.networkCalls, 0);
  const written = JSON.parse(await readFile(outPath, "utf8"));
  assert.equal(written.execution.mode, "local");
});

test("assembleNonSpeechDraft 保留同句多关系与嵌套实体，仍拦截同区间标签冲突", () => {
  const relText = "赵宁把合同交给孙林，周航感谢李明。";
  const relItems = convertItems(
    "relations",
    [
      { itemText: relText, label: "交给", subject: "赵宁", object: "孙林" },
      { itemText: relText, label: "感谢", subject: "周航", object: "李明" },
    ],
    relText,
  );
  const relDraft = assembleNonSpeechDraft("relations", relText, { remote: relItems });
  assert.equal(relDraft.source, "model");
  assert.equal(relDraft.items.length, 2);

  const nerText = "北京市朝阳区开会。";
  const nerItems = convertItems(
    "ner",
    [
      { itemText: "北京市朝阳区", label: "LOCATION", occurrence: 0 },
      { itemText: "北京市", label: "LOCATION", occurrence: 0 },
    ],
    nerText,
  );
  const nerDraft = assembleNonSpeechDraft("ner", nerText, { remote: nerItems });
  assert.equal(nerDraft.source, "model");
  assert.equal(nerDraft.items.length, 2);

  const conflictNer = convertItems(
    "ner",
    [
      { itemText: "周航", label: "PERSON", occurrence: 0 },
      { itemText: "周航", label: "ORGANIZATION", occurrence: 0 },
    ],
    "周航参会。",
  );
  assert.equal(assembleNonSpeechDraft("ner", "周航参会。", { remote: conflictNer }).items.length, 0);
});

test("hybrid 被过滤的 HanLP 机构提示不压制有效的 UIE 机构候选", () => {
  const text = "张三前往星辰科技。";
  const localNlp = {
    engine: "hanlp-portable-1.8.6",
    stages: { rows: "ready" },
    rows: [[2, 8, "ORGANIZATION"]],
    uie: { state: "ready", rows: [[4, 8, "ORGANIZATION"]] },
  };
  const sentences = [{ itemText: text, occurrence: 0 }];
  const hybridMentions = buildMentions({ text, starts: [0] }, sentences, localNlp);
  assert.ok(hybridMentions.some((m) => m.row[0] === "星辰科技" && m.row[1] === "ORGANIZATION"));
  const localMentions = localSentenceMentions(text, 0, localNlp);
  assert.ok(localMentions.some((m) => m.word === "星辰科技" && m.label === "ORGANIZATION"));
});

test("taxonomy.assertions 使用 convertAssertions 固定单位置角色并过滤单据支付句", () => {
  const rels = assertions("relations", "张三购买张三公司产品。");
  assert.equal(rels.length, 1);
  assert.deepEqual(rels[0].subject.spans, [{ start: 0, end: 2, surfaceText: "张三" }]);
  assert.deepEqual(rels[0].object.spans, [{ start: 4, end: 10, surfaceText: "张三公司产品" }]);
  assert.deepEqual(assertions("relations", "支付申请单上列明支付100元。"), []);
  assert.deepEqual(assertions("events", "支付申请单上列明支付100元。"), []);
});

test("chatReview 不为 paragraphs 附加多余 occurrence，且截断含 emoji 的 note 不破坏代理对", () => {
  const text = "第一段。\n第二段。";
  const paragraphsLayer = [{ itemText: "第一段。\n" }, { itemText: "第二段。" }];
  const unchanged = reviewChat(
    { text, revisionId: "r1", layers: { paragraphs: paragraphsLayer } },
    { task: "paragraphs", items: structuredClone(paragraphsLayer) },
  );
  assert.equal(unchanged.unchanged, "paragraphs");
  assert.equal(unchanged.task, undefined);

  const emojiRes = reviewChat(
    { text: "星桥", revisionId: "r1", layers: { ner: [{ itemText: "星桥", occurrence: 0, label: "LOCATION" }] } },
    { task: "ner", findings: [{ index: 0, note: "a" + "😀".repeat(160) }] },
  );
  assert.equal(emojiRes.findings[0].note.isWellFormed(), true);
});

test("requestedLayers 与 appGuide 正确区分排除范围、通用编程问答与 Smark 指引", () => {
  assert.deepEqual(requestedLayers("跳过分词，核查实体和关系"), ["ner", "relations"]);
  assert.deepEqual(requestedLayers("除了分词以外只核查实体"), ["ner"]);
  assert.ok(!requestedLayers("除了分词都核查").includes("segmentation"));
  assert.equal(requestedLayers("除了分词都核查").length, 10);

  for (const general of [
    "如何用 Vue 写一个表单组件？",
    "怎么优化 MySQL 数据库索引？",
    "帮我写一段 Java 后端登录接口代码",
    "原文里的统计数据在哪里提到的？",
  ]) {
    assert.equal(appGuide(general), undefined, `Should not hijack: ${general}`);
  }
  assert.ok(appGuide("我的任务有哪些")?.cards?.length);
  assert.ok(appGuide("本项目前端后端和数据库")?.cards?.length);
});

test("assistant 兼容 JSON 中含三反引号的补丁，空消息返回 invalidMessage", async () => {
  const codeText = "示例代码\n```js\nlet x = 1;\n```";
  const items = [{ itemText: "```js\nlet x = 1;\n```", occurrence: 0, label: "WORK" }];
  const res = await assist(
    { text: codeText, revisionId: "r1", message: "核查实体", remoteConsent: true, layers: {}, history: [] },
    async () => ({ payload: { reply: "已核查\n```smark\n" + JSON.stringify({ task: "ner", items }) + "\n```" } }),
  );
  assert.equal(res.task, "ner");
  assert.equal(res.invalidReview, undefined);
  assert.equal(res.items[0].itemText, items[0].itemText);

  await assert.rejects(
    assist({ text: "开", revisionId: "r1", message: "   ", remoteConsent: true, layers: {}, history: [] }),
    (err) => err?.code === "invalidMessage",
  );
});

test("chatStream 将畸形 SSE 帧与非法 UTF-8 统一归类为 invalidProviderResponse", async () => {
  const makeResp = (chunks) =>
    new Response(
      new ReadableStream({
        start(controller) {
          for (const c of chunks) controller.enqueue(c);
          controller.close();
        },
      }),
      { headers: { "Content-Type": "text/event-stream; charset=utf-8" } },
    );
  const enc = (s) => new TextEncoder().encode(s);
  for (const chunks of [
    [enc("data: null\n\ndata: [DONE]\n\n")],
    [enc('data: {"choices":[null]}\n\ndata: [DONE]\n\n')],
    [Uint8Array.of(0xff, 0xfe)],
  ]) {
    await assert.rejects(readCompletion(makeResp(chunks), () => {}), (err) => err?.code === "invalidProviderResponse");
  }
});

test("cli.mjs 使用 --previous 跨模式重试时透传 previousMode，保留模式专属复核校验", async () => {
  const text = "林夏提交了报告。";
  const cfg = {
    id: "p1",
    model: "m1",
    baseUrl: "https://example.org/v1",
    apiKey: randomUUID(),
    timeoutSeconds: 10,
  };
  const modelReq = {
    requestId: randomUUID(),
    revisionId: "rev-1",
    text,
    mode: "model",
    tasks: ["events", "paragraphs"],
  };
  const modelReceipt = await annotate(modelReq, cfg, {
    mode: "model",
    useCache: false,
    providerCall: async () => ({
      payload: { events: [[0, "提交", { subject: ["林夏"], object: ["不存在"] }]] },
      log: {},
    }),
  });
  assert.equal(modelReceipt.layers.events.status, "failed");
  const prevPath = resolve(dir, "prev-model.json");
  const reqPath = resolve(dir, "retry-local-req.json");
  const outPath = resolve(dir, "retry-local-out.json");
  await writeFile(prevPath, JSON.stringify(modelReceipt));
  await writeFile(
    reqPath,
    JSON.stringify({
      ...modelReq,
      mode: "local",
    }),
  );
  const retried = await cliMain(["--input", reqPath, "--output", outPath, "--previous", prevPath]);
  assert.equal(retried.execution.mode, "local");
  assert.equal(retried.execution.networkCalls, 0);
  assert.equal(retried.layers.paragraphs.status, "success");
});
