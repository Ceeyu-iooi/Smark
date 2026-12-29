import {test} from "node:test";
import assert from "node:assert/strict";
import {assist} from "./assistant.js";
import {chatView} from "./chatViews.js";
import {localCommand,wantsReview} from "./chatCommands.js";
import {clauseActors} from "./grounding.js";
import {localSemanticItems} from "./localSemantic.js";

const layers={segmentation:[{itemText:"开"}],pos:[{tokenIndex:0,label:"NOUN"}]};
const input={text:"开",revisionId:"r",message:"核查纠错当前文本的标注结果并帮我修正",remoteConsent:true,thinking:true,layers,history:[]};

test("an unchanged token layer allows a validated POS repair from a bare object",async()=>{
  const reviews=[{task:"segmentation",changes:[]},{task:"pos",changes:[{index:0,word:"开",from:"NOUN",label:"VERB"}]}];
  const result=await assist(input,async()=>({payload:{reply:JSON.stringify({reviews})}}));
  assert.equal(result.items[0].label,"VERB");
  assert.equal(layers.pos[0].label,"NOUN");
});
test("unconfigured classroom deployment offers manual review without a remote call",async()=>{
  const result=await assist({...input,remoteConsent:false},()=>assert.fail());
  assert.equal(result.local,true);
  assert.ok(!result.items);
});
test("no patch if thinking took the entire response budget",async()=>{
  for(const code of ["providerTimeout","chatTokenLimit","emptyCompletion"]){
    const result=await assist(input,async()=>{throw {code,log:{promptTokens:16}};});
    assert.equal(result.reviewFailure,code);
    assert.equal(result.usage.input,16);
    assert.ok(!result.items);
  }
});
test("local layer commands, software guidance and correction intents stay separate",()=>{
  assert.equal(chatView("查看全部图层",layers,"r").groups.length,11);
  assert.equal(chatView("查看词性标注",layers,"r").groups[0].rows[0].itemText,"开");
  assert.equal(localCommand("请检查词性标注"),null);
  assert.ok(wantsReview("把这个词改为动词"));
  assert.equal(chatView("我的任务有哪些",layers,"r").cards[0].action,"collaboration");
  assert.deepEqual(chatView("本项目前端后端和数据库",layers,"r").cards.map(c=>c.action),["erd","developer","library"]);
});
test("repeat arguments follow disposal and passive direction with unique evidence",()=>{
  for(const itemText of ["林夏把图册归还，林夏借出图册。","图册被林夏归还，图册由小陈接收。"]){
    const pair=clauseActors({itemText,label:"归还"},"林夏","图册","📚"+itemText);
    assert.deepEqual(pair.map(a=>a.occurrences),[[0],[0]]);
  }
  const itemText="图册被林夏归还，图册被林夏归还。";
  assert.equal(clauseActors({itemText,label:"归还"},"林夏","图册",itemText),null);
});
test("paired contrast preserves exact evidence",()=>{
  const text="虽然下了雨，但是读书会照常举行。";
  const items=localSemanticItems(text,{localOnly:true});
  assert.equal(items[0].label,"EXPLANATION");
  assert.equal(items.map(i=>i.itemText).join(""),text);
});
