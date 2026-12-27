import test from "node:test";
import assert from "node:assert/strict";
import {nextQuestions,firstQuestion,usageSummary} from "../src/chatActions.js";
import {taskScope} from "../src/assignment.js";

test("conversation usage counts only reported remote receipts and preserves zero",()=>{
  const messages=[
    {role:"assistant",usage:{input:100,output:10,cached:0}},
    {role:"user",text:"导出"},
    {role:"assistant",local:true},
    {role:"assistant",usage:{input:50,cached:null}}
  ];
  assert.deepEqual(usageSummary(messages),{input:150,output:10,cached:0,missing:1,remote:2});
  assert.equal(usageSummary(messages.slice(1)).cached,null);
});

test("opening and follow-up questions track the attachment and last exchange",()=>{
  const layers={events:[{}],ner:[{itemText:"林岚"}]};
  assert.equal(nextQuestions(layers,[])[0],firstQuestion);
  const questions=nextQuestions(layers,[{text:"查看事件关系图"},{view:{kind:"graph"}}]);
  assert.ok(!questions.includes("查看事件关系图"));
  assert.match(questions[0],/起因和结果/);
  assert.ok(questions.includes("导出标注 JSON"));
});

test("assigned responsibility is distinct from whose turn it is",()=>{
  const row={assigneeId:"a",reviewerId:"b",nextAction:"wait"};
  assert.equal(taskScope(row,"mine","a"),true);
  assert.equal(taskScope(row,"todo","a"),false);
  assert.equal(taskScope(row,"mine","c"),false);
  assert.equal(taskScope({...row,nextAction:"review"},"todo","b"),true);
  assert.equal(taskScope(row,"team","c"),true);
});
