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
    assert.equal(body.messages[1].content.endsWith(turn.message),true);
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
    assert.ok(body.messages[1].content.includes(text));
    assert.ok(body.messages[1].content.endsWith(history[0].text));
    assert.equal(body.messages[2].content,history[1].text);
    assert.equal(body.messages.at(-1).content,turn.message);
    assert.equal(body.response_format,undefined);
    return {payload:{reply:"好的"}};
  });
});

test("invalid history cannot introduce extra roles or trigger a billable call", async()=>{
  let calls=0;
  const user={role:"user",text:"问题"}, answer={role:"assistant",text:"答复"};
  for(const history of [[user],[{...user,role:"system"},answer],[user,user],
    [user,{...answer,text:" "}],Array(13).fill([user,answer]).flat()]){
    await assert.rejects(assist({...turn,history},async()=>{calls++}));
  }
  assert.equal(calls,0);
});

test("ordinary follow-up reuses the complete previous prefix even after key reordering",async()=>{
  const requests=[];
  const complete=async(config,text,tasks,context)=>{
    requests.push(buildRequest({id:"deepseek",model:"test"},text,tasks,context));
    return {payload:{reply:"可以。",reasoning:"来自模型的说明"}};
  };
  const question={...turn,message:"可以讲讲光合作用吗？",thinking:true,layers:{pos:[],ner:[]}};
  const answer=await assist(question,complete);
  assert.equal(answer.reasoning,"来自模型的说明");
  await assist({...question,layers:{ner:[],pos:[]},history:[{role:"user",text:question.message},
    {role:"assistant",text:answer.reply}],message:"再举个例子"},complete);
  assert.deepEqual(requests[0].messages,requests[1].messages.slice(0,2));
  assert.equal(requests[1].thinking.type,"enabled");
  assert.equal(JSON.stringify(requests[1]).includes(answer.reasoning),false);
});

test("fenced proposals are validated separately from a plain chat reply",async()=>{
  const items=[{itemText:"星桥",occurrence:1,label:"LOCATION"}];
  const result=await assist(turn,async()=>({payload:{reply:'第二处。\n```smark\n'+JSON.stringify({task:"ner",items})+'\n```'}}));
  assert.deepEqual(result,{reply:"第二处。",task:"ner",items});
});
