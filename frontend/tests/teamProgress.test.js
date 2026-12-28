import assert from "node:assert/strict";
import test from "node:test";
import {adminFirst, completionPercent, readTeamSummary} from "../src/teamProgress.js";

const counts={assigned:8,completed:3,unassigned:3,total:11,members:5};
test("团队统计只认互斥的文档分类；已完成是已分配的子集",()=>{
  assert.deepEqual(readTeamSummary({...counts,extra:20}),counts);
  assert.equal(completionPercent(counts),38);
  for (const bad of [null,{...counts,total:12},{...counts,completed:9},{...counts,members:-1},{...counts,unassigned:0.5}])
    assert.throws(()=>readTeamSummary(bad));
});
test("无已分配与已有任务但无完成不会显示同一百分比",()=>{
  assert.equal(completionPercent({assigned:0,completed:0}),null);
  assert.equal(completionPercent({...counts,completed:0}),0);
  assert.equal(completionPercent({...counts,completed:8}),100);
});
test("仅默认排序置顶所有管理员且不改变组内剩余量顺序或输入",()=>{
  const rows=[{id:1,role:"member"},{id:2,role:"admin"},{id:3,role:"member"},{id:4,role:"admin"}];
  assert.deepEqual(adminFirst(rows).map(x=>x.id),[2,4,1,3]);
  assert.deepEqual(rows.map(x=>x.id),[1,2,3,4]);
});

test("无可靠责任人的历史标注计入总数但不进入待分配",()=>{
  const legacy={...counts,total:13,unresolved:2};
  assert.deepEqual(readTeamSummary(legacy),legacy);
  assert.throws(()=>readTeamSummary({...legacy,total:11}));
  assert.throws(()=>readTeamSummary({...legacy,unresolved:-1,total:10}));
});
