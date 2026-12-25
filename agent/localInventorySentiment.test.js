import test from "node:test";
import assert from "node:assert/strict";
import {localQuantityFacts} from "./localFactProof.js";
import {localSentimentItems} from "./localSentiment.js";
const evidence=tokens=>({engine:"hanlp-portable-1.8.6",stages:{tokens:"ready"},tokens,localOnly:true});
test("source-aligned complete inventory, not a bare product noun or rating",()=>{
 const cases=[
 ["房内有电脑，数字电视。",[["房内","nr"],["有","v"],["电脑","n"],["，","w"],["数字","n"],["电视","n"],["。","w"]]],
 ["AMD双核CPU，250G硬盘，还带摄像头",[["AMD","nx"],["双","m"],["核","n"],["CPU","nx"],["，","w"],["250","m"],["G","nx"],["硬盘","n"],["，","w"],["还","d"],["带","v"],["摄像头","n"]]],
 ["自带数字小键盘",[["自","p"],["带","v"],["数字","n"],["小","a"],["键盘","n"]]],
 ["操作系统为DOS版本！",[["操作系统","l"],["为","p"],["DOS","nx"],["版本","n"],["！","w"]]]
 ];
 for(const [text,tokens] of cases){
   const e=evidence(tokens);
   assert.equal(localQuantityFacts(text,e).get(text),"NEUTRAL");
   const rows=localSentimentItems(text,e);
   assert.deepEqual(rows.map(r=>r.label),["NEUTRAL"]);
   assert.equal(rows[0].itemText,text);
   assert.equal(rows[0].spans[0].end,Array.from(text).length);
   assert.equal(localQuantityFacts(text,{...e,tokens:tokens.slice(1)}).size,0);
 }
});
test("inventory cannot treat evaluation, missing features, hypothetical or unknown objects as facts",()=>{
 const cases=[
 ["只有鼠标。",[["只有","v"],["鼠标","n"],["。","w"]]],
 ["自带很差的键盘。",[["自带","v"],["很","d"],["差","a"],["的","uj"],["键盘","n"],["。","w"]]],
 ["房内有电脑，糟糕的电视。",[["房内","n"],["有","v"],["电脑","n"],["，","w"],["糟糕","a"],["的","uj"],["电视","n"],["。","w"]]],
 ["带摄像头，质量未知。",[["带","v"],["摄像头","n"],["，","w"],["质量","n"],["未知","v"],["。","w"]]],
 ["电脑，电视。",[["电脑","n"],["，","w"],["电视","n"],["。","w"]]],
 ["没有预装office。",[["没有","v"],["预装","v"],["office","nx"],["。","w"]]]
 ];
 for(const [text,tokens] of cases)assert.notEqual(localQuantityFacts(text,evidence(tokens)).get(text),"NEUTRAL",text);
});
