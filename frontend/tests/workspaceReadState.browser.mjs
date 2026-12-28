// Build the frontend first; the production UI runs solely against synthetic, intercepted reads.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const assets = new URL(process.env.SMARK_TEST_DIST || "../dist/", import.meta.url);
const origin = "http://127.0.0.1:43291";
const error = { code: "operationFailed", message: "操作未完成；请重试，或检查本地服务配置。" };
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BINARY || undefined });
try {
  for (const count of [0, 37]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
    const initial = Promise.withResolvers();
    let reads = 0;
    const documents = count ? [{ id: "example", title: "合成示例", updatedAt: "2026-01-01T00:00:00Z" }] : [];
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/" || /^\/(assets|avatars)\/[\w.-]+$/.test(url.pathname)) {
        const file = url.pathname === "/" ? "/index.html" : url.pathname;
        return route.fulfill({path: fileURLToPath(new URL(file.slice(1), assets))});
      }
      if (url.pathname === "/api/v1/auth/me") return route.fulfill({json: {
        id: "synthetic", username: "test", role: "member", authEnabled: true, seenEditions: ["0.1.3.1-12"],
      }});
      if (url.pathname === "/api/v1/workspace") {
        if (++reads === 1) await initial.promise;
        if (reads !== 2) return route.fulfill({status: 500, json: {error}});
        return route.fulfill({json: {documents, jobs: [], statistics: {documentCount: count, savedCount: 0,
          annotatedCount: 0, itemCounts: {}, coverage: {}, entityLabels: {}, posLabels: {}, keywords: []}, meta: {}}});
      }
      if (url.pathname === "/api/v1/jobs") return route.fulfill({json: []});
      if (url.pathname === "/api/v1/models") return route.fulfill({json: {providers: []}});
      return route.abort();
    });
    await page.goto(origin, {waitUntil: "domcontentloaded"});
    const library = page.locator(".sidebar-actions .nav-meta"), recent = page.locator(".sidebar-section-title span");
    await page.getByText("正在读取最近文本…", {exact:true}).waitFor();
    assert.equal(await library.count(), 0);
    assert.equal(await recent.count(), 0);
    initial.resolve();
    await page.getByText("最近文本暂不可用", {exact:true}).waitFor();
    await page.getByText(error.message, {exact:true}).waitFor();
    assert.equal(await library.count(), 0);
    assert.equal(await recent.count(), 0);
    await page.getByRole("button", {name: "重新连接"}).click();
    await library.waitFor();
    assert.equal(await library.textContent(), String(count));
    assert.equal(await recent.textContent(), String(documents.length));
    await page.locator(".sidebar-actions button").filter({hasText:"统计"}).click();
    await page.getByText(error.message, {exact:true}).waitFor();
    assert.equal(await library.textContent(), String(count));
    assert.equal(await recent.textContent(), String(documents.length));
    await page.close();
  }
  console.log("Workspace read states passed: pending, first failure, retry, verified empty/non-empty, stale refresh.");
} finally {
  await browser.close();
}
