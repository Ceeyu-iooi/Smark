import test from "node:test";
import assert from "node:assert/strict";
import { localItems } from "./localAnnotation.js";

test("classic HanLP place words use NOUN without changing token spans or f localizers", () => {
  const text = "前厅在楼下，桌子上有门牌。";
  const nlp = {engine:"hanlp-portable-1.8.6",tokens:[
    ["前厅","s"],["在","p"],["楼下","s"],["，","w"],
    ["桌子","n"],["上","f"],["有","v"],["门牌","n"],["。","w"],
  ]};
  const tokens = localItems("segmentation",text,nlp);
  const tags = localItems("pos",text,nlp,tokens);
  assert.equal(tags.length,tokens.length);
  assert.deepEqual(tags.map(x=>x.label),["NOUN","ADP","NOUN","PUNCT","NOUN","X","VERB","NOUN","PUNCT"]);
  assert.deepEqual(tags.map(x=>x.spans),tokens.map(x=>x.spans));
  assert.deepEqual(tags.map(x=>x.tokenItemId),tokens.map(x=>x.itemId));
});
