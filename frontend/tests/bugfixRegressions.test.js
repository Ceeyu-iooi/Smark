import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

test("usage-charts stretch() reads baseLayout.dated instead of out-of-scope dated", () => {
  const source = readFileSync(resolve("frontend/src/charts/lingxi/usage-charts.js"), "utf8");
  const stretchStart = source.indexOf("const stretch = () =>");
  const stretchEnd = source.indexOf("const observer = new ResizeObserver", stretchStart);
  assert.ok(stretchStart > 0 && stretchEnd > stretchStart);
  const stretchBody = source.slice(stretchStart, stretchEnd);
  assert.ok(stretchBody.includes("baseLayout.dated"), "stretch() should read baseLayout.dated");
  assert.equal(/(?<![.\w])dated\b/.test(stretchBody), false, "stretch() must not reference bare dated");
});

test("App.vue and UpdatesDialog.vue guard global shortcuts and bulletin prompt on dialog:modal", () => {
  const app = readFileSync(resolve("frontend/src/App.vue"), "utf8");
  const updates = readFileSync(resolve("frontend/src/components/UpdatesDialog.vue"), "utf8");
  assert.equal(app.includes('querySelector("dialog[open]")'), false);
  assert.equal(updates.includes('querySelector("dialog[open]")'), false);
  assert.ok(app.includes('querySelector("dialog:modal")'));
  assert.ok(updates.includes('querySelector("dialog:modal")'));
});
