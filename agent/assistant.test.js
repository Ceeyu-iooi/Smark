import test from "node:test";
import assert from "node:assert/strict";
import {assist} from "./assistant.js";
import {buildRequest} from "./provider.js";

const turn={remoteConsent:true,revisionId:"revision",text:"星桥与星桥",layers:{},message:"仅标第二处地点",history:[]};

test("assistant passes a separate prompt and validates repeated surface forms",async()=>{
  const payload={reply:"第二处是地名",task:"ner",items:[{itemText:"星桥",label:"LOCATION",occurrence:1}]};
  const result=await assist(turn,async(_,text,tasks,context)=>{
    const body=buildRequest({model:"test"},text,tasks,context);
    assert.deepEqual(tasks,["assistant"]);
    assert.equal(JSON.parse(body.messages[1].content).message,turn.message);
    return {payload};
  });
  assert.deepEqual(result,payload);
  assert.deepEqual(turn.layers,{});
});

test("assistant refuses missing consent before calling and rejects fabricated spans",async()=>{
  let calls=0;
  const complete=async()=>{calls++;return {payload:{reply:"建议",task:"ner",items:[{itemText:"无此词",label:"PERSON"}]}}};
  await assert.rejects(assist({...turn,remoteConsent:false},complete));
  assert.equal(calls,0);
  await assert.rejects(assist(turn,complete));
  assert.equal(calls,1);
});
