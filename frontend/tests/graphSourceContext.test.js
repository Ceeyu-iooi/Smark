import test from "node:test";
import assert from "node:assert/strict";
import {assertionSourceContext as context, eventContext} from "../src/graphPresentation.js";

function record(text, itemText, occurrence=0) {
  let at=text.indexOf(itemText);
  for (let i=0;i<occurrence && at!==-1;i++) at=text.indexOf(itemText,at+itemText.length);
  const start=[...text.slice(0,at)].length;
  return {itemText, spans:[{start,end:start+[...itemText].length}]};
}

test("only the selected occurrence in nearby original context, not a same-named neighbour",()=>{
  const quote="林清拜访陈禾", text="🏞前日记录："+quote+"。\r\n讨论预案："+quote+"，尚未安排。\r\n其他发言：已经执行。";
  const item=record(text,quote,1), source=[...text];
  assert.deepEqual(context(source,item),{prefix:"讨论预案：",quote,suffix:"，尚未安排。"});
  assert.deepEqual(context(source,record(text,quote)),{prefix:"🏞前日记录：",quote,suffix:"。"});
  assert.equal(context([...text.replace("讨论预案："+quote,"讨论预案：已经离开了！")],item),null);
});

test("stop at sentence boundaries and show nothing for whole-sentence evidence",()=>{
  const text="计划不是事实。纪要转述：“林清交付陈禾。”次日另有安排。";
  const quote="林清交付陈禾。";
  assert.deepEqual(context([...text],record(text,quote)),{prefix:"纪要转述：“",quote,suffix:"”"});
  const whole="其实林清交付陈禾。";
  const next="他可能还会交付。";
  assert.equal(context([...(whole+next)],record(whole+next,whole)),null);
});

test("no fallback to nearby string for invalid, ambiguous or overlong coordinates",()=>{
  const text="陈禾交付林清。".repeat(4);
  const item=record(text,"陈禾交付林清");
  for(const malformed of [{...item,spans:[null]}, {...item,spans:[...item.spans,...item.spans]},
    {...item,itemText:"换了原文"}, {...item,spans:[{start:-1,end:2}]}, {...item,spans:[{start:0,end:100}]}])
    assert.equal(context([...text],malformed),null);
  const long="长".repeat(160)+"：陈禾交付林清。";
  assert.equal(context([...long],record(long,item.itemText)),null);
});


test("the existing event timeline still exposes its adjacent disclaimer",()=>{
  const quote="宋静拜访阮行。", text="说明：下文为虚构。"+quote+"这不是事实记录。另有条目。";
  const item=record(text,quote);
  assert.equal(context([...text],item),null);
  assert.equal(eventContext([...text],item),"说明：下文为虚构。"+quote+"这不是事实记录。另有条目。");
});
