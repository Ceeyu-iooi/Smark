// Optional browser check: build frontend first, then run this file with Node 24
// and an externally provided Playwright + Chromium. No production data.
// The production UI runs against a synthetic HTTP contract, not a real DB.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const title = "小河图书角 · 合成示例";
const revision = { id: "r1", documentId: "sample", revisionNumber: 1, textBody: "林岚借书。" };
const words = ["林岚", "借", "书", "。"];
const item = (itemText, label, index) => {
  const start = revision.textBody.indexOf(itemText);
  return { itemText, label, itemId: String(index), spans: [{ start, end: start + itemText.length }] };
};
const layer = items => ({ status: "success", result: { items } });
const snapshot = {
  id: "first", documentId: "sample", revisionId: revision.id, revision, producerKind: "manual",
  createdAt: "2026-01-01T00:00:00Z",
  layers: {
    ner: layer([item("林岚", "PERSON", 0)]),
    segmentation: layer(words.map((word, i) => item(word, "", i))),
    pos: layer(words.map((word, i) => item(word, ["PROPN", "VERB", "NOUN", "PUNCT"][i], i))),
  },
};
let doc = {
  id: revision.documentId, rowVersion: 1, title, source: { kind: "manual" }, currentRevisionId: revision.id,
  currentSnapshotId: snapshot.id, snapshot, revision, updatedAt: snapshot.createdAt,
};
const writes = [], downloads = [], errors = [];
const { promise: pending, resolve: release } = Promise.withResolvers();
let failRead = false;

// Native file downloads bypass Playwright's request interception in Chromium.
const files = createServer((req, res) => {
  const path = req.url.replace(/^\/api\/v1/, "");
  if (!/^\/documents\/sample\/exports\/first\?format=(md|txt|json)$/.test(path)) return res.writeHead(404).end();
  downloads.push(path);
  res.setHeader("Content-Disposition", "attachment; filename=sample." + path.split("=")[1]);
  res.end("合成导出");
});
await new Promise(resolve => files.listen(0, "127.0.0.1", resolve));
files.unref();
const origin = "http://127.0.0.1:" + files.address().port;

async function routeRequest(route) {
  const request = route.request(), url = new URL(request.url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname === "/" || url.pathname === "/reference/diagrams/system-architecture.html" ||
      /^\/(?:assets|avatars)\/[\w.-]+$/.test(url.pathname)) {
    const file = url.pathname === "/" ? "/index.html" : url.pathname;
    return route.fulfill({ path: fileURLToPath(new URL("../dist" + file, import.meta.url)) });
  }
  const path = url.pathname.replace(/^\/api\/v1/, "");
  if (request.method() !== "GET") {
    writes.push({ method: request.method(), path, body: request.postDataJSON() });
    if (writes.length === 1) {
      await pending;
      doc = { ...doc, rowVersion: 2, currentSnapshotId: "second", snapshot: {
        ...snapshot, id: "second", createdAt: "2026-01-02T00:00:00Z",
        layers: { ...snapshot.layers, ner: layer([item("林岚", "LOCATION", 0)]) },
      } };
      failRead = true;
    } else if (writes.length === 2) {
      return route.fulfill({ status: 409, json: { error: { message: "文本版本有变化。" } } });
    } else {
      doc = { ...doc, rowVersion: 3, currentRevisionId: "r2", currentSnapshotId: null, snapshot: null,
        revision: { ...revision, id: "r2", revisionNumber: 2, textBody: request.postDataJSON().text } };
    }
    return route.fulfill({ json: doc });
  }
  if (path === "/documents/sample" && failRead) {
    failRead = false;
    return route.fulfill({ status: 503, json: { error: { message: "回读暂不可用。" } } });
  }
  if (path.includes("/exports/")) return route.continue();
  const data = {
    "/auth/me": { seenEditions: ["0.1.3.1-8"], id: "demo", username: "demo", role: "member", authEnabled: true },
    "/meta": {}, "/jobs": [], "/models": { providers: [] },
    "/statistics": { documentCount: 1, savedCount: doc.snapshot ? 1 : 0, itemCounts: {}, entityLabels: {} },
    "/documents": { rows: [doc], total: 1, page: 1, size: 16 },
    "/documents/sample": doc,
    "/documents/sample/revisions": { revisions: [revision], snapshots: [snapshot] },
    "/documents/sample/snapshots/first": snapshot,
  };
  data["/workspace"] = { documents:[doc], jobs:[], statistics:data["/statistics"], meta:{} };
  return data[path] ? route.fulfill({ json: data[path] }) : route.abort();
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BINARY || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", routeRequest);
  await page.goto(origin);
  const button = name => page.getByRole("button", { name, exact: true });
  const menuItem = name => page.getByRole("menuitem", { name, exact: true });
  const toast = text => page.locator(".toast-stack").getByText(text).last().waitFor();
  const save = page.locator(".save-primary"), more = page.locator(".save-more");
  const key = name => page.keyboard.press(name);
  // The current-version action belongs to the history popover, not the toolbar.
  async function returnToCurrent() {
    await button("版本历史").click();
    await button("回到当前版本").click();
    await key("Escape");
  }
  const formats = async () => {
    await more.click();
    await menuItem("放弃修改").waitFor();
    await menuItem("导出为").click();
    await menuItem("Markdown").waitFor();
    await page.waitForFunction(() => {
      const parent = document.querySelector("#save-options").getBoundingClientRect();
      const child = document.querySelector("#save-formats").getBoundingClientRect();
      return child.left >= parent.right && child.left - parent.right < 6 &&
        child.right <= innerWidth - 7 && parent.left >= 7 && child.bottom <= innerHeight - 7;
    });
    assert.deepEqual(await page.locator("#save-formats [role=menuitem]").allTextContents(), ["Markdown", "JSON", "TXT"]);
  };
  const noSnapshot = async () => {
    await formats();
    assert.equal(await page.locator("#save-formats [href]").count(), 0);
    await key("Enter");
    await toast("请先保存标注，再导出。");
    assert.equal(await menuItem("Markdown").evaluate(el => el === document.activeElement), true);
    await key("Escape");
    await key("Escape");
    assert.equal(await more.evaluate(el => el === document.activeElement), true);
  };
  await page.getByRole("main").getByRole("button", { name: title, exact: true }).click();
  assert.ok(await save.isDisabled());
  await page.locator("#rail-right-pos-heading").click();
  await page.locator(".extraction-pos .tag-group").first().waitFor();
  const tags = await page.locator(".extraction-pos .utility-button").evaluateAll(elements =>
    elements.map(el => [el.textContent, parseFloat(getComputedStyle(el).borderRadius), el.offsetHeight]));
  assert.equal(tags.length, 4);
  await button("实词").click();
  assert.equal(await page.locator(".extraction-pos .utility-button[aria-pressed=true]").count(),3);
  await button("全不选").click();
  assert.equal(await page.locator(".mark-pos").count(),0);
  await button("全选").click();
  assert.ok(tags.every(([text, radius, height]) => /^\p{Script=Han}+ · 1$/u.test(text) && radius >= height / 2));

  await page.locator("#rail-right-ner-heading").click()
  await page.locator("[data-entity]").first().click()
  await button("选择命名实体").click()
  await page.locator(".choices .tag-LOCATION").click()
  assert.equal(await page.locator(".annotation-inspector").count(),0)
  await button("撤销").click();
  assert.ok(await save.isDisabled());
  assert.equal(writes.length, 0);
  await button("重做").click();
  await page.locator(".save-context input").first().check();
  await save.click();
  await page.locator('.save-primary[aria-busy="true"]').waitFor();
  assert.ok(await save.isDisabled());
  assert.equal(await save.innerText(), "保存");
  assert.ok(await save.isDisabled());
  release();
  await page.getByText(/快照已保存，暂时无法重新读取/).waitFor();
  assert.ok(await save.isDisabled());
  assert.equal(writes.length, 1);
  assert.equal(writes[0].method, "POST");
  assert.equal(writes[0].path, "/documents/sample/snapshots");
  assert.equal(writes[0].body.layers.ner[0].label, "LOCATION");

  await button("版本历史").click();
  await page.locator("[data-kind=snapshot] .revision-entry").click();
  await page.locator(".workspace-meta").getByText(/历史快照/).first().waitFor();
  await key("Escape");
  assert.ok(await save.isDisabled());
  for (const [name, ext] of [["Markdown", "md"], ["JSON", "json"], ["TXT", "txt"]]) {
    await formats();
    const [download] = await Promise.all([page.waitForEvent("download"), menuItem(name).click()]);
    assert.equal(download.suggestedFilename(), "sample." + ext);
    assert.equal(await readFile(await download.path(), "utf8"), "合成导出");
    assert.equal(downloads.at(-1), "/documents/sample/exports/first?format=" + ext);
  }
  await returnToCurrent();
  await button("版本历史").click();
  await page.locator("[data-kind=revision] .revision-entry").click();
  await page.locator(".workspace-meta").getByText(/历史原文/).waitFor();
  await key("Escape");
  await noSnapshot();
  await returnToCurrent();
  await button("编辑原文").click();
  assert.ok(await save.isDisabled());
  assert.equal(writes.length, 1);
  const draft = revision.textBody + "明日归还。";
  await page.locator(".inline-source-editor").fill(draft);
  await button("撤销").click();
  assert.ok(await save.isDisabled());
  await button("重做").click();
  assert.equal(await page.locator(".inline-source-editor").inputValue(), draft);
  await save.click();
  await button("载入最新版本并保留输入").waitFor();
  assert.ok(await save.isDisabled());
  assert.equal(writes.length, 2);
  assert.equal(await page.locator(".inline-source-editor").inputValue(), draft);
  await button("载入最新版本并保留输入").click();
  await page.getByText("对照最新原文").waitFor();
  await save.click();
  await toast("文本已保存。");
  assert.deepEqual(writes.map(row => row.method), ["POST", "PUT", "PUT"]);
  assert.equal(writes.at(-1).body.text, draft);
  await page.setViewportSize({ width: 320, height: 720 });
  await noSnapshot();
  assert.equal(downloads.length, 3);
  assert.deepEqual(errors, []);
  console.log("通过：圆角词性、无更新、撤销、并发保存、回读失败、历史下载、原文冲突及 320px 无快照菜单");
} finally {
  release();
  await browser.close();
  files.close();
}
