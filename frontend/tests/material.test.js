import assert from "node:assert/strict";
import test from "node:test";
import { applyMaterial, normalizeMaterial } from "../src/material.js";

test("unrecognized or unset preferences resolve to the unmodified classic style", () => {
  for (const value of [null, undefined, "", "dark", "GLASS", {}, "toString"]) assert.equal(normalizeMaterial(value), "classic");
});
test("clearing a material doesn't reset color mode, motion, or other settings", () => {
  const root = { dataset: { theme: "dark", motion: "reduced" } };
  for (const value of ["glass", "neo"]) {
    assert.equal(applyMaterial(root, value), value);
    assert.deepEqual(root.dataset, { theme: "dark", motion: "reduced", material: value });
  }
  applyMaterial(root, "classic");
  assert.deepEqual(root.dataset, { theme: "dark", motion: "reduced" });
});
