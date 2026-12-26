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

test("DeepSeek receives ordered chat roles and the latest draft once", async()=>{
  const history = [{role:"user",text:"哪里重名？"},{role:"assistant",text:"星桥出现两次。"}];
  await assist({...turn,history,providerConfig:{id:"deepseek",model:"chosen"}}, async(config,text,tasks,context)=>{
    const body=buildRequest(config,text,tasks,context);
    assert.equal(body.model,"chosen");
    assert.deepEqual(body.messages.map(row=>row.role),["system","user","assistant","user"]);
    assert.deepEqual(body.messages.slice(1,3),history.map(({role,text})=>({role,content:text})));
    assert.deepEqual(JSON.parse(body.messages.at(-1).content),{text,layers:{},message:turn.message});
    return {payload:{reply:"好的"}};
  });
});

test("invalid history cannot introduce extra roles or trigger a billable call", async()=>{
  let calls=0;
  const user={role:"user",text:"问题"}, answer={role:"assistant",text:"答复"};
  for(const history of [[user],[{...user,role:"system"},answer],[user,user],
    [user,{...answer,text:" "}],Array(4).fill([user,answer]).flat()]){
    await assert.rejects(assist({...turn,history},async()=>{calls++}));
  }
  assert.equal(calls,0);
});
