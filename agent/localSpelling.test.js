import assert from "node:assert/strict";
import test from "node:test";
import {localErrorsItems} from "./localErrors.js";
import {enrichSpelling} from "./localSpelling.js";
import {localAnalysis} from "./uieHints.js";

test("only long spelling inputs receive a bounded extra timeout",async t=>{
  const budgets=[];
  t.mock.method(AbortSignal,"timeout",ms=>{
    budgets.push(ms);
    return new AbortController().signal;
  });
  const offline=async()=>({ok:false,status:503});
  for(const [kind,len] of [["syntax",220],["opinion",50],["spelling",128],["spelling",221],["spelling",256]])
    assert.equal(await localAnalysis("📎".repeat(len),kind,offline),null);
  assert.deepEqual(budgets,[450,450,450,636,700]);
});

test("optional spelling suggestions preserve existing evidence, literals and protected names",()=>{
  const text="📎我己经出发。黎明来了。“己经”写在纸上。再接再励。";
  const rows=localErrorsItems(text,{localOnly:true,rows:[[7,9,"PERSON"]],
    spelling:[[2,"已",.99],[7,"李",.999],[13,"已",.999],[21,"载",.99]]});
  assert.deepEqual(rows.map(r=>[r.itemText,r.suggestion]),[["己","已"],["再接再励","再接再厉"]]);
  assert.equal(rows[0].spans[0].start,2);
  for(const spelling of [[[1,"已",.89]],[[1,"已",1],[1,"意",1]],[[1,"已",NaN]],[[1,"张三",1]]])
    assert.deepEqual(localErrorsItems("我己经出发。",{localOnly:true,spelling}),[]);
  assert.equal(localErrorsItems("我己经出发。",{spelling:[[1,"已",1]]}).length,0);
});
test("particle corrections require both contexts",()=>{
  const scan=t=>localErrorsItems(t,{localOnly:true}).map(r=>r.suggestion);
  assert.deepEqual(scan("他跑的很快。她认真得阅读了课文。"),["得","地"]);
  for(const text of ["他的学习态度很好。","她认真的学习态度值得肯定。","跑得快。","她是认真学习的。"])
    assert.deepEqual(scan(text),[]);
});
test("remote modes never request the local spelling model",async()=>{
  for(const mode of ["hybrid","model"])
    assert.equal(await enrichSpelling({mode,tasks:["errors"],text:"测试。"},null,null,()=>assert.fail()),null);
});
