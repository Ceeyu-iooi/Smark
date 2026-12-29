import test from "node:test";
import assert from "node:assert/strict";
import {compareLayer,blocks,inlineParts} from "../src/chatPresentation.js";
import {sendChat,visibleReply} from "../src/chatStream.js";

test("ordinary X and quoted code stay literal while Markdown tables expose labels",()=>{
  assert.equal(inlineParts("X")[0].tag,undefined);
  assert.equal(inlineParts("\x60VERB\x60")[0].code,true);
  assert.equal(inlineParts("NOUN")[0].tag,"NOUN");
  const parsed=blocks("## 核查\n| 原词 | 类别 |\n| --- | --- |\n| 花 | NOUN |");
  assert.equal(parsed[0].heading,true);
  assert.deepEqual(parsed[1].table[1],["花","NOUN"]);
});
test("even partial commands are hidden from streamed replies",()=>{
  const tail="\x60\x60\x60smark\n{\"task\":\"pos\"}\n\x60\x60\x60";
  for(let i=1;i<=tail.length;i++)assert.equal(visibleReply("正文"+tail.slice(0,i)),"正文");
});
test("compare by original occurrence and source token, not extraneous provider fields",()=>{
  const layers={segmentation:[{itemText:"开"}],pos:[{tokenIndex:0,label:"NOUN"}]};
  const edits=compareLayer("pos",[{tokenIndex:0,label:"VERB",itemText:"错"}],layers);
  assert.equal(edits.length,1);
  assert.equal(edits[0].after.word,"开");
  const ner=[{itemText:"桥",occurrence:0,label:"LOCATION"},{itemText:"桥",occurrence:1,label:"PERSON"}];
  const changes=compareLayer("ner",[ner[0],{...ner[1],label:"LOCATION",roles:{subject:"桥"}}],{ner});
  assert.equal(changes[0].after.position,"第 2 处");
  assert.equal(changes.length,1);
});
test("partial replies cannot authorize saving or resending",async t=>{
  const incoming=[];
  const fetch=t.mock.method(globalThis,"fetch",async()=>new Response('{"event":"progress","kind":"reply","text":"好"}\n'));
  await assert.rejects(sendChat("/test",{},(kind,text)=>incoming.push([kind,text])),/中断/);
  assert.deepEqual(incoming,[["reply","好"]]);
  assert.equal(fetch.mock.callCount(),1);
});

test("a multi-layer suggestion restores as one edit, including dependent POS",async()=>{
  const {captureEdit,restoreEdit}=await import("../src/manualDraft.js");
  const layers={segmentation:[{itemText:"星河"}],pos:[{tokenIndex:0,label:"PROPN"}]};
  const initial=structuredClone(layers);
  const before=captureEdit(layers,"ner",["ner","segmentation"]);
  delete layers.pos;
  layers.segmentation=[{itemText:"星"},{itemText:"河"}];
  layers.ner=[{itemText:"星河",label:"PERSON",occurrence:0}];
  const expected=structuredClone(layers);
  const redo=restoreEdit(layers,before);
  assert.deepEqual(layers,initial);
  restoreEdit(layers,redo);
  assert.deepEqual(layers,expected);
});
