import test,{after} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,readdir,writeFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
const dir=await mkdtemp(join(tmpdir(),"sem-consensus-"));
process.env.SEMANOTE_RUNTIME_ROOT=dir;
after(()=>rm(dir,{recursive:true,force:true}));
const {annotate}=await import("./agent.js");
const {validateResponse}=await import("./contract.js");
const text="🌿入库。入库。", labels=["TOPIC","EXPLANATION"];
const cfg={id:"fake",model:"fixture",baseUrl:"https://example.invalid",apiKey:"unused",timeoutSeconds:10};
async function run(payload,{source=text,useCache=false,observe=()=>{}}={}) {
  const req={requestId:"consensus",revisionId:"r",mode:"model",text:source,tasks:["semantic","keywords"]};
  const out=await annotate(req,cfg,{mode:"model",autoRepair:false,useCache,providerCall:async(_cfg,_text,tasks)=>{
    observe(tasks);return {payload:{...payload,keywords:["入库"]},log:{}};
  }});
  validateResponse(req,out);
  assert.equal(out.layers.keywords.status,"success");
  return out.layers.semantic;
}
test("同时提供语义分类字段时未知标签、相反语义、无原文或缺行不能被别名遮住",async()=>{
  const direct=[["🌿入库。","EXPLANATION",0],["入库。","TOPIC",1]];
  for(const payload of [
    {semantic:["TOPIC","REQUEST"],semanticLabels:labels},
    {semanticLabels:labels,semantic_labels:["OTHER","EXPLANATION"]},
    {semantic:direct,semantic_labels:labels},
    {semantic:[["不存在","TOPIC",0],["入库。","EXPLANATION",1]],semanticLabels:labels},
    {semantic:null,semanticLabels:labels},
    {semantic:labels,semanticLabels:labels,semantic_labels:{0:"TOPIC"}},
  ]){
    const failed=await run(payload);
    assert.equal(failed.status,"failed");assert.equal(failed.result,null);
  }
});
test("多种编码同一结论：中文别名、乱序、证据引用、完整数字的历史切片均接受",async()=>{
  for(const p of [
    {semantic:labels,semanticLabels:["主题","说明"],semantic_labels:[[1,"EXPLANATION"],[0,"TOPIC"]]},
    {evidence:["🌿入库。","入库。"],semantic:[[1,"说明",1],[0,"TOPIC",0]],semanticLabels:labels},
    {semantic:[{index:1,label:"说明"},{index:0,label:"主题"}],semantic_labels:labels},
  ])assert.deepEqual((await run(p)).result.items.map(i=>[i.label,i.spans[0].start]),[["TOPIC",0],["EXPLANATION",4]]);
  const numeric=await run({semanticLabels:["TOPIC","说明"],semantic_labels:["主题","EXPLANATION","EXPLANATION"]},
    {source:"入库。约12,300元。"});
  assert.deepEqual(numeric.result.items.map(i=>i.itemText),["入库。","约12,300元。"]);
});
test("仅在获许的模型运行中重验旧语义缓存，关键词沿用；之后二者均复用",async()=>{
  const calls=[], opts={source:"到站入库。",useCache:true,observe:ts=>calls.push(ts)};
  await run({semanticLabels:["OTHER"]},opts);
  const [filename]=await readdir(join(dir,"annotation-cache"));
  const path=join(dir,"annotation-cache",filename), old=JSON.parse(await readFile(path,"utf8"));
  delete old.semanticConsensusVersion;
  await writeFile(path,JSON.stringify(old));
  assert.equal((await run({semanticLabels:["TOPIC"],semantic:["OTHER"]},opts)).status,"failed");
  assert.equal((await run({semanticLabels:["主题"],semantic:["TOPIC"]},opts)).status,"success");
  assert.deepEqual((await run({},opts)).result.items.map(x=>x.label),["TOPIC"]);
  assert.deepEqual(calls.slice(1),[["semantic"],["semantic"]]);
});
