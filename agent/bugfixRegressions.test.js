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
const { validateResponse } = await import("./contract.js");
const { assertions, enrichEntities } = await import("./taxonomy.js");
const { localSixItems } = await import("./localSixLayers.js");
const { groundEntities } = await import("./modelOutput.js");
const { main: cliMain } = await import("./cli.mjs");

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
