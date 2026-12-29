import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";
import {draftModelAssertions} from "../frontend/src/annotationPresentation.js";
const cfg={id:"fixture",model:"unused",apiKey:"not-used",baseUrl:"https://example.org/v1",timeoutSeconds:10};
const tasks=["events","relations","keywords"], word="纸盒";
const text="🧰石皓清点纸盒。云绛交还器具。";
const good={itemText:"石皓清点纸盒",label:"清点",subject:"石皓",object:"纸盒"};
const bad={itemText:"云绛交还器具",label:"交还",subject:"云绛",object:"不存在的器具"};
async function replay(records,{source=text,mode="model",id="r1",prev}={}){
  const req={requestId:"assertion-review-fixture",revisionId:id,text:source,tasks,mode};
  const payload={relations:records,events:records.map(({subject,object,...item})=>({...item,roles:{subject:[subject],object:[object]}})),keywords:[source.includes(word)?word:"器具"]};
  let calls=0;
  const out=await annotate(req,cfg,{mode,useCache:false,autoRepair:false,previousResponse:prev,providerCall:async()=>{calls++;return {payload,log:{}}}});
  assert.equal(calls,1);
  validateResponse(req,out);
  return {req,out};
}
test("一好一坏保留准确坐标的纯模型原文核对条目，原层仍失败且其他层照常",async()=>{
  const {req,out}=await replay([good,good,bad]);
  assert.equal(out.status,"partialFailure");
  assert.equal(out.layers.keywords.status,"success");
  assert.deepEqual(Object.keys(out.modelAssertionReview.tasks).sort(),["events","relations"]);
  assert.equal(out.modelAssertionReview.source,"model-exact-clause");
  for(const t of ["events","relations"]){
    assert.equal(out.layers[t].status,"failed");
    assert.equal(out.layers[t].result,null);
    assert.deepEqual(out.execution.assertionDiagnostics[t],{verified:1,rejected:1,uninspected:0});
    const rows=out.modelAssertionReview.tasks[t];
    assert.deepEqual(rows,[{itemText:"🧰石皓清点纸盒。",label:"清点",start:0,end:8,
      subject:{itemText:"石皓",start:1,end:3},object:{itemText:"纸盒",start:5,end:7},
      citation:{itemText:"石皓清点纸盒",start:1,end:7}}]);
  }
  const doc={id:"d",currentRevisionId:req.revisionId,revision:{textBody:req.text},snapshot:{layers:{events:{status:"success"}}}};
  const job={id:"j",documentId:"d",revisionId:req.revisionId,request:req,response:out,state:out.status};
  const old=structuredClone(doc.snapshot);
  assert.equal(draftModelAssertions(doc,job,{historical:false,canAnnotate:true}).length,2);
  assert.deepEqual(doc.snapshot,old);
  for(const [d,j,opts] of [
    [{...doc,currentRevisionId:"past"},job,{}],
    [{...doc,archived:true},job,{}],
    [doc,job,{historical:true}],
    [doc,job,{canAnnotate:false}],
    [doc,{...job,state:"success"},{}],
    [doc,{...job,request:{...req,mode:"hybrid"}},{}],
    [doc,{...job,response:{...out,modelAssertionReview:{...out.modelAssertionReview,source:"local-unreadable-block"}}},{}],
  ]) assert.deepEqual(draftModelAssertions(d,j,{historical:false,canAnnotate:true,...opts}),[]);
});
test("异常回执、偏移篡改、跨修订、或成功层上的候选均不能通过契约",async()=>{
  const {req,out}=await replay([good,bad]);
  for(const shape of [
    r=>r.modelAssertionReview.tasks.events[0].subject.start++,
    r=>r.modelAssertionReview.tasks.events[0].citation.start++,
    r=>r.modelAssertionReview.tasks.events[0].label=["清点"],
    r=>r.modelAssertionReview.tasks.events.push(r.modelAssertionReview.tasks.events[0]),
    r=>r.modelAssertionReview.tasks.keywords=r.modelAssertionReview.tasks.events,
    r=>r.modelAssertionReview.revisionId="other",
    r=>r.modelAssertionReview.source="local-unreadable-block",
    r=>r.execution.mode="hybrid",
    r=>delete r.execution.assertionDiagnostics.events,
  ]){
    const sample=structuredClone(out);
    shape(sample);
    assert.throws(()=>validateResponse(req,sample),{code:"invalidReview"});
  }
  const done=(await replay([good])).out;
  assert.throws(()=>validateResponse(req,{...done,modelAssertionReview:out.modelAssertionReview}),{code:"invalidReview"});
});
test("只读通道不展示另一角色的邻分句、跨换行引文、重复词面或无有效证据回包",async()=>{
  const sources=[
    {source:"秦基存档纸盒，许蘅搬走展架。云绛交还器具。",good:{itemText:"纸盒，许蘅搬走展架",label:"存档",subject:"许蘅",object:"纸盒"}},
    {source:"班表写着“\n许蘅保存纸盒。\n请仅供朗读”。云绛交还器具。",good:{itemText:"许蘅保存纸盒",label:"保存",subject:"许蘅",object:"纸盒"}},
    {source:"许蘅保存纸盒。许蘅保存纸盒。云绛交还器具。",good:{itemText:"许蘅保存纸盒",label:"保存",subject:"许蘅",object:"纸盒"}},
  ];
  for(const q of sources){
    const {out}=await replay([q.good,bad],{source:q.source});
    assert.equal(out.modelAssertionReview,undefined);
  }
  assert.equal((await replay([bad])).out.modelAssertionReview,undefined);
  assert.equal((await replay([good,bad],{mode:"hybrid"})).out.modelAssertionReview,undefined);
});
test("重试失败回包不回植旧内容，另两层仍以当前回包为准",async()=>{
  const {out:orig}=await replay([good,bad]);
  assert.equal(orig.modelAssertionReview.tasks.events.length,1);
  const {out}=await replay([bad],{prev:orig});
  assert.equal(out.modelAssertionReview,undefined);
  for(const t of ["events","relations"]) assert.equal(out.layers[t].result,null);
  assert.deepEqual(out.layers.keywords,orig.layers.keywords);
});

test("旧流程允许换句但只读票据不得展示换句或不全的原始引用",async()=>{
  const source="原安排明天另查。\n蔡雯封存纸盒。云绛交还器具。";
  const relocated={itemText:"原安排明天另查",sentenceIndex:0,label:"封存",subject:"蔡雯",object:"纸盒"};
  const shortCitation={itemText:"封存纸盒",label:"封存",subject:"蔡雯",object:"纸盒"};
  for(const claim of [relocated,shortCitation]){
    const {out}=await replay([claim,bad],{source});
    assert.equal(out.execution.assertionDiagnostics.events.verified,1);
    assert.equal(out.execution.assertionDiagnostics.relations.verified,1);
    assert.equal(out.modelAssertionReview,undefined);
  }
});
test("只照抄有明确否定或计划的合法标签，不能把同样原文改称已经发生",async()=>{
  const source="郝岚未归还纸盒。古泊拟签署合同。云绛交还器具。";
  const first={itemText:"郝岚未归还纸盒",label:"未归还",subject:"郝岚",object:"纸盒"};
  const second={itemText:"古泊拟签署合同",label:"拟签署",subject:"古泊",object:"合同"};
  const unsupported=[{...first,label:"归还"},{...second,label:"签署"}];
  const {out}=await replay([first,second,...unsupported,bad],{source});
  for(const rows of Object.values(out.modelAssertionReview.tasks)){
    assert.deepEqual(rows.map(r=>r.label),["未归还","拟签署"]);
    assert.equal(rows.length,2);
  }
});
test("两句原文完全相同：第二句引用不能偷用第一句角色；合法第二处保留",async()=>{
  const source="贺南送还纸盒。\n贺南送还纸盒。\n云绛交还器具。";
  const second={itemText:"贺南送还纸盒。",sentenceIndex:1,label:"送还",
    subject:{itemText:"贺南",occurrences:[1]},object:{itemText:"纸盒",occurrences:[1]}};
  const wrong={...second,subject:{...second.subject,occurrences:[0]}};
  const fail=(await replay([wrong,bad],{source})).out;
  assert.equal(fail.execution.assertionDiagnostics.events.verified,1);
  assert.equal(fail.execution.assertionDiagnostics.relations.verified,1);
  assert.equal(fail.modelAssertionReview,undefined);
  const okay=(await replay([second,wrong,bad],{source})).out;
  for(const rows of Object.values(okay.modelAssertionReview.tasks)){
    assert.equal(rows.length,1);
    assert.equal(rows[0].start,8);
    assert.equal(rows[0].citation.start,8);
    assert.equal(rows[0].subject.start,8);
    assert.equal(rows[0].object.start,12);
  }
});

test("model review stays at origin while local/hybrid retry only failed assertion layers",async()=>{
  const {req,out:prior}=await replay([good,bad]), original=structuredClone(prior);
  for(const mode of ["local","hybrid"]){
    const dest={...req,mode}; const batches=[];
    const output=await annotate(dest,cfg,{mode,previousResponse:prior,previousMode:"model",useCache:false,
      providerCall:async(_,part,tasks)=>{
        batches.push([...tasks]);return {payload:{events:[{itemText:good.itemText,label:good.label,
          roles:{subject:[good.subject],object:[good.object]}}],relations:[good]},log:{}};
      }});
    validateResponse(dest,output);
    assert.deepEqual(output.layers.keywords,original.layers.keywords);
    assert.deepEqual(batches.map(b=>b.sort()),mode==="local"?[]:[["events","relations"]]);
    assert.equal(output.modelAssertionReview,undefined);
    assert.deepEqual(prior,original);
  }
  // Exercise the actual typed JSON bridge, not only annotate().
  const result=spawnSync(process.execPath,["agent/bridge.mjs"],{encoding:"utf8",
    env:{...process.env,SEMANOTE_UIE_HINTS:"0"},input:JSON.stringify({
      action:"annotate",request:{...req,mode:"local"},previousMode:"model",previousResponse:prior,remoteConsent:false
    })});
  assert.equal(result.status,0,result.stdout);
  const output=JSON.parse(result.stdout);
  assert.equal(output.execution.mode,"local");
  assert.equal(output.execution.networkCalls,0);
  assert.deepEqual(output.layers.keywords,original.layers.keywords);
  assert.equal(output.modelAssertionReview,undefined);
});
test("changing retry route cannot relax origin review, text or revision validation",async()=>{
  const {req,out:prior}=await replay([good,bad]);
  let calls=0;
  const run=(old,previousMode,dest={...req,mode:"hybrid"})=>annotate(dest,cfg,{
    mode:"hybrid",previousResponse:old,previousMode,useCache:false,providerCall:async()=>{calls++;throw new Error("unexpected");}
  });
  const altered=structuredClone(prior);altered.modelAssertionReview.tasks.events[0].subject.start++;
  await assert.rejects(run(altered,"model"),{code:"invalidReview"});
  await assert.rejects(run(prior,"local"),{code:"incompatibleRetry"});
  await assert.rejects(run(prior,"invalid"),{code:"incompatibleRetry"});
  await assert.rejects(run(prior,undefined),{code:"invalidReview"}); // never infer origin from receipt itself
  await assert.rejects(run(prior,"model",{...req,mode:"hybrid",revisionId:"other"}),{code:"incompatibleRetry"});
  await assert.rejects(run(prior,"model",{...req,mode:"hybrid",text:"不同原文。"}),{code:"incompatibleRetry"});
  assert.equal(calls,0);
});
