import test from "node:test";
import assert from "node:assert/strict";
import { collectParties } from "./judgmentParties.js";

test("角色字段只跨一行识别匿名姓名", () => {
  assert.deepEqual(collectParties("原告：\n顾某1，男。").names, [{word:"顾某1",index:4,label:"PERSON"}]);
  assert.deepEqual(collectParties("原告：\n\n顾某1，男。").names, []);
});
