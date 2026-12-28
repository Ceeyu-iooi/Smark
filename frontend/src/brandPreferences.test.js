import test from "node:test";
import assert from "node:assert/strict";
import {adoptSmarkPreferences} from "./brandPreferences.js";
test("brand upgrade preserves existing preferences without importing unrelated data", () => {
  const data = new Map([["semanote.pinned","[]"],["semanote.theme","dark"],["smark.theme","light"],["semanote.secret","skip"]]);
  const storage = {getItem: key => data.get(key) ?? null, setItem: (key,val) => data.set(key,val)};
  adoptSmarkPreferences(storage); adoptSmarkPreferences(storage);
  assert.equal(data.get("smark.pinned"),"[]"); assert.equal(data.get("smark.theme"),"light");
  assert.equal(data.has("smark.secret"),false); assert.equal(data.get("semanote.theme"),"dark");
});