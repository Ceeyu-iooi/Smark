import assert from "node:assert/strict";
import test, {after} from "node:test";
import {mkdtemp, rm, readFile, readdir, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
const root=await mkdtemp(join(tmpdir(),"smark-mirror-citation-"));
process.env.SEMANOTE_RUNTIME_ROOT=root;
after(()=>rm(root,{force:true,recursive:true}));
const {annotate}=await import("./agent.js");
const {validateResponse}=await import("./contract.js");
const cfg={id:"offline",model:"fixture",baseUrl:"https://example.invalid",apiKey:"unused",timeoutSeconds:10};
const run=async (text,rows,{useCache=false,onCall=()=>{},mode="model"}={})=>{
  const request={text,requestId:"fixture-id",revisionId:"r",mode,tasks:["keywords","relations","events","paragraphs"]};
  const response=await annotate(request,cfg,{mode,autoRepair:false,useCache,providerCall:async(_,__,tasks)=>{
    onCall(tasks);
    return {payload:{keywords:["通知"],relations:rows,events:rows.map(({subject:s,object:o,...x})=>({...x,roles:{subject:[s],object:[o]}}))},log:{}};
  }});
  validateResponse(request,response);
  assert.equal(response.layers.paragraphs.status,"success");
  return response;
};
const word=(a,b,quote)=>({itemText:quote,label:"通知",subject:a,object:b});
const text="🌛早班换岗，甲组通知乙组，乙组通知甲组。";
const forward=word("甲组","乙组","甲组通知乙组"), bad=word("甲组","乙组","乙组通知甲组");
test("忽略周围无关分句，不能把明确引用的反方向关系移到相邻的正向分句",async()=>{
  for(const q of [bad,{...bad,itemText:"乙组通知甲组。"}]){
    const result=await run(text,[q]);
    for(const task of ["relations","events"]){
      assert.equal(result.layers[task].error.code,"conflictingQuoteRoles");
      assert.equal(result.layers[task].result,null);
      assert.equal(result.modelAssertionReview?.tasks?.[task],undefined);
    }
    assert.equal(result.layers.keywords.status,"success");
  }
});
test("一条错向不污染其余只读核对结果和其他成功层",async()=>{
  const x=await run("姚贞通知穆青。"+text,[word("姚贞","穆青","姚贞通知穆青"),forward,bad]);
  for(const task of ["events","relations"]){
    assert.equal(x.layers[task].status,"failed");
    const [v]=x.modelAssertionReview.tasks[task];
    assert.equal(x.modelAssertionReview.tasks[task].length,1);
    assert.deepEqual([v.subject.start,v.object.start],[0,4]);
    assert.equal(v.citation.itemText,"姚贞通知穆青");
  }
  assert.equal(x.layers.keywords.status,"success");
});
test("完整证据不凭新规则生造断言；正确引用有精确角色位置",async()=>{
  for(const [r,coords] of [[forward,[6,10]],[word("乙组","甲组","乙组通知甲组。"),[13,17]],
      [{...forward,itemText:text},[6,10]]]){
    const x=await run(text,[r]);
    for(const t of ["relations","events"]){
      const i=x.layers[t].result.items[0];
      assert.deepEqual([(i.subject??i.roles.subject[0]).spans[0].start,(i.object??i.roles.object[0]).spans[0].start],coords);
    }
  }
});
test("旧混合布局缓存只重验对应模型层；当前缓存不额外请求",async()=>{
  const calls=[], opts={useCache:true,onCall:ts=>calls.push(ts)};
  await run(text,[forward],opts);
  const [name]=(await readdir(join(root,"annotation-cache"))).filter(n=>n.endsWith(".model.json"));
  const file=join(root,"annotation-cache",name), data=JSON.parse(await readFile(file,"utf8"));
  assert.equal(data.relationsQuoteVersion,2);
  data.relationsQuoteVersion=1;await writeFile(file,JSON.stringify(data));
  const x=await run(text,[bad],opts);
  assert.equal(x.layers.relations.error.code,"conflictingQuoteRoles");
  assert.equal(x.layers.events.status,"success");assert.equal(x.layers.keywords.status,"success");
  const restored=await run(text,[forward],opts);
  await run(text,[],opts);
  assert.equal(restored.layers.relations.status,"success");
  assert.deepEqual(calls.slice(1),[["relations"],["relations"]]);
});
