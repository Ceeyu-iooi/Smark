import test from "node:test";
import assert from "node:assert/strict";
import {nextQuestions,firstQuestion,usageSummary} from "../src/chatActions.js";
import {myTurn, taskScope, canSubmit, annotationState, matchesStatus, defaultReviewer, submitTicket, validTickets, activityAction} from "../src/assignment.js";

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
  assert.equal(myTurn({...row,participation:"assignee"}),true);
  assert.equal(myTurn({...row,participation:"reviewer"}),false);
  assert.equal(taskScope(row,"mine","a"),true);
  assert.equal(taskScope(row,"todo","a"),true);
  assert.equal(taskScope(row,"todo","b"),false);
  assert.equal(taskScope({...row,archived:true},"todo","a"),false);
  assert.equal(taskScope(row,"mine","c"),false);
  assert.equal(taskScope({...row,nextAction:"review"},"todo","b"),true);
  assert.equal(taskScope(row,"team","c"),true);
});

test("batch submission pins visible revisions and never follows a changed snapshot",()=>{
  const base={id:"one",rowVersion:2,currentSnapshotId:"s1",state:"assigned",nextAction:"submit"};
  const chosen=[submitTicket(base)];
  assert.equal(annotationState(base),"saved");
  assert.equal(matchesStatus({...base,state:"returned"},"returned"),true);
  assert.equal(canSubmit({...base,nextAction:"wait"}),false);
  assert.deepEqual(validTickets(chosen,[base]),chosen);
  for(const changed of [{rowVersion:3},{currentSnapshotId:"s2"},{archived:true},{nextAction:"review"}])
    assert.deepEqual(validTickets(chosen,[{...base,...changed}]),[]);
  assert.deepEqual(validTickets(chosen,[]),[]);
});

test("自动认领与管理员派发到达同一状态但使用不同动作名称",()=>{
  assert.equal(activityAction({toState:"assigned",autoClaim:true}),"自动认领");
  assert.equal(activityAction({toState:"assigned",autoClaim:false}),"派发");
  assert.equal(activityAction({toState:"assigned"}),"派发");
  assert.equal(activityAction({toState:"submitted",autoClaim:true}),"提交");
  assert.equal(activityAction({toState:"accepted",autoClaim:false}),"通过");
});

test("任务流转与当前标注进度分别筛选",()=>{
  for(const state of ["assigned","submitted","returned","accepted"]) {
    for(const annotation of ["pending","candidate","saved"]) {
      const row={state,annotationState:annotation};
      assert.equal(annotationState(row),annotation);
      assert.ok(matchesStatus(row,annotation));
      assert.ok(matchesStatus(row,state));
      assert.ok(matchesStatus(row,""));
      assert.equal(matchesStatus(row,annotation==="saved"?"candidate":"saved"),false);
    }
  }
});
test("先选 admin 验收，避开标注员和停用账号",()=>{
  const users=[{id:"a",username:"other",role:"admin"},{id:"b",username:"admin",role:"admin"},{id:"c",username:"member",role:"member"}];
  assert.equal(defaultReviewer(users,"c"),"b");
  assert.equal(defaultReviewer(users,"b"),"a");
  assert.equal(defaultReviewer([{...users[1],active:false},users[2]],"b"),"c");
  assert.equal(defaultReviewer([users[1]],"b"),"");
});
