import test, {after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdir,mkdtemp,readFile,writeFile,rm} from "node:fs/promises";
import {resolve} from "node:path";

const root=resolve("profile/verification/model-symbol-pos");
await mkdir(root,{recursive:true});
const runtime=await mkdtemp(resolve(root,"case-"));
process.env.SEMANOTE_RUNTIME_ROOT=runtime;
after(()=>rm(runtime,{recursive:true}));
const {annotate}=await import("./agent.js");
const {validateResponse}=await import("./contract.js");
const {cacheIdentity}=await import("./provider.js");

const words=["🧭","增长","15","%","，","详见","§","4","。"];
const tags=["SYM","VERB","NUM","SYM","PUNCT","VERB","SYM","NUM","PUNCT"];
const text=words.join("");
const tuple=(w,t)=>w.map((word,i)=>[word,t[i]]);
const at=(x,i,v)=>x.map((y,j)=>i===j?v:y);
const labels=r=>r.layers.pos.result?.items.map(row=>row.label);
const req=(extra={})=>({requestId:randomUUID(),revisionId:randomUUID(),text,tasks:["pos","keywords"],mode:"model",...extra});
const config=(apiKey=randomUUID())=>({id:"fixture",model:"fixture",apiKey,baseUrl:"https://example.org/v1",jsonMode:true,timeoutSeconds:10});
async function run(payload, {request=req(),cfg=config(),cache=false,previousResponse,localNlp}={}){
  const calls=[];
  const r=await annotate(request,cfg,{mode:request.mode,useCache:cache,previousResponse,localNlp,
    providerCall:async(_cfg,source,tasks,ctx)=>{
      calls.push({source,tasks,segmentation:ctx.segmentation});
      if(payload===null)assert.fail("verified warm case made provider call");
      return {payload:structuredClone(payload),log:{}};
    }});
  validateResponse(request,r);
  assert.equal(r.execution.networkCalls,calls.length);
  if (r.layers.pos.status==="success") {
    const a=r.layers.segmentation.result,b=r.layers.pos.result;
    assert.deepEqual(b.items.map(x=>x.tokenItemId),a.items.map(x=>x.itemId));
    assert.deepEqual(b.items.map(x=>x.spans),a.items.map(x=>x.spans));
    for(const row of b.items)for(const {start,end} of row.spans)
      assert.equal(Array.from(request.text).slice(start,end).join(""),row.itemText);
  }
  return {r,calls};
}

test("纯模型对精确 '%' 和 '§' 保留明确 SYM，常规标点仍为 PUNCT",async()=>{
  for (const payload of [
    {tokens:tuple(words,tags)},
    {tokens:tuple(words,tags),posLabels:tags},
    {segmentation:words,posLabels:tags,pos_labels:tags},
    {tokens:words.map((word,i)=>({word,pos:tags[i]}))},
    {segmentation:words,posLabels:tags},
  ]){
    const {r,calls}=await run({...payload,keywords:["增长"]});
    assert.deepEqual(labels(r),tags);
    assert.equal(r.layers.keywords.status,"success");
    assert.equal(calls.length,1);
  }
});

test("精确 SYM 与同词位 PUNCT 矛盾时不保存词性，分词和关键词保持独立",async()=>{
  for (const payload of [
    {tokens:tuple(words,tags),posLabels:at(tags,3,"PUNCT")},
    {tokens:tuple(words,at(tags,6,"PUNCT")),posLabels:tags},
    {segmentation:words,posLabels:tags,pos_labels:at(tags,6,"PUNCT")},
  ]){
    const {r,calls}=await run({...payload,keywords:["增长"]});
    assert.equal(r.layers.pos.error.code,"invalidPos");
    assert.equal(r.layers.pos.result,null);
    assert.equal(r.layers.segmentation.status,"success");
    assert.equal(r.layers.keywords.status,"success");
    assert.equal(calls.length,1);
  }
});

test("组合、缺失、未核实重复流、宽字符替换和未申报符号不会推断 SYM",async()=>{
  const full=tuple(words,tags);
  const grouped=full.slice(0,2).concat([["15%","SYM"]],full.slice(4));
  const notQuoted=full.filter((_,i)=>i!==3);
  const omittedOther=full.filter((_,i)=>i!==8);
  for(const [tokens,extra,percentLabel,sectionLabel] of [
    [grouped,{},"PUNCT","SYM"],
    [notQuoted,{},"PUNCT","PUNCT"],
    [omittedOther,{posLabels:at(tags,3,"PUNCT")},"PUNCT","PUNCT"],
    [at(full,3,["％","SYM"]),{},"PUNCT","PUNCT"],
    [at(full,3,["%","PUNCT"]),{},"PUNCT","SYM"],
    [at(full,3,["%","NOUN"]),{},"PUNCT","SYM"],
  ]) {
    const {r,calls}=await run({tokens,keywords:["增长"],...extra});
    assert.equal(r.layers.pos.status,"success");
    assert.equal(labels(r)[3],percentLabel);
    assert.equal(labels(r)[6],sectionLabel);
    assert.equal(calls.length,1);
  }
  const fullWidth=at(words,3,"％");
  const {r}=await run({tokens:tuple(fullWidth,tags),keywords:["增长"]},{request:req({text:fullWidth.join("")})});
  assert.equal(labels(r)[3],"PUNCT");
});

test("缺漏或多出的相邻同形符号不能绑定到任意一个词位",async()=>{
  const one=[["10","NUM"],["%","SYM"],["结束","VERB"],["。","PUNCT"]];
  const two=[["10","NUM"],["%","SYM"],["%","PUNCT"],["结束","VERB"],["。","PUNCT"]];
  for(const [source,tokens,want] of [
    ["10%%结束。",one,["PUNCT","PUNCT"]],
    ["10%结束。",two,["PUNCT"]],
    ["10%%结束。",two,["SYM","PUNCT"]],
  ]){
    const {r}=await run({tokens,keywords:["结束"]},{request:req({text:source})});
    const symbols=r.layers.pos.result.items.filter(row=>row.itemText==="%");
    assert.deepEqual(symbols.map(row=>row.label),want);
    assert.deepEqual(symbols.map(row=>row.spans[0].start),want.map((_,i)=>2+i));
  }
});
test("重复符号按各自原文词位保留模型标签，重跑不动已成功层",async()=>{
  const request=req({text:"10%与20%。"});
  const fixed=["10","%","与","20","%","。"], wanted=["NUM","SYM","CCONJ","NUM","PUNCT","PUNCT"];
  const seed=await run({segmentation:fixed,keywords:["20"]},{request});
  assert.equal(seed.r.layers.pos.status,"failed");
  const {r,calls}=await run({posLabels:wanted},{request,previousResponse:seed.r});
  assert.deepEqual(calls.map(c=>[c.tasks,c.segmentation]),[[["pos"],fixed]]);
  assert.deepEqual(labels(r),wanted);
  assert.deepEqual(r.layers.segmentation.result,seed.r.layers.segmentation.result);
  assert.deepEqual(r.layers.keywords.result,seed.r.layers.keywords.result);
  assert.notEqual(r.layers.pos.result.items[1].spans[0].start,r.layers.pos.result.items[4].spans[0].start);
});

test("只请求分词时，附带词性零调用复用；旧进程改写标签后须重验",async()=>{
  const cfg=config(), request=req({tasks:["segmentation"]});
  const first=await run({tokens:tuple(words,tags),posLabels:tags},{request,cfg,cache:true});
  assert.equal(first.r.layers.pos.status,"notRequested");
  const warm=await run(null,{request:req({tasks:["pos"]}),cfg,cache:true});
  assert.equal(warm.calls.length,0);
  assert.deepEqual(labels(warm.r),tags);
  const path=resolve(runtime,"annotation-cache",cacheIdentity(cfg,text)+".model.json"), entry=JSON.parse(await readFile(path,"utf8"));
  assert.equal(entry.posEvidenceVersion,1);
  for(const i of [3,6])entry.pos[i].label="PUNCT";
  await writeFile(path,JSON.stringify(entry));
  // Old code may preserve unknown fields but replace the stored POS rows.
  const legacy=await run({posLabels:tags},{request:req({tasks:["pos"]}),cfg,cache:true});
  assert.equal(legacy.calls.length,1);
  assert.deepEqual(labels(legacy.r),tags);
  const warmed=await run(null,{request:req({tasks:["pos"]}),cfg,cache:true});
  assert.equal(warmed.calls.length,0);
  assert.deepEqual(labels(warmed.r),tags);
});

test("只请求分词时，附带词性矛盾不写缓存，保留分词并按普通补跑取证",async()=>{
  const cfg=config(), first=await run({tokens:tuple(words,tags),posLabels:at(tags,3,"PUNCT")},
    {request:req({tasks:["segmentation"]}),cfg,cache:true});
  assert.equal(first.r.layers.segmentation.status,"success");
  const path=resolve(runtime,"annotation-cache",cacheIdentity(cfg,text)+".model.json");
  const stored=JSON.parse(await readFile(path,"utf8"));
  assert.equal(Object.hasOwn(stored,"pos"),false);
  const next=await run({posLabels:tags},{request:req({tasks:["pos"]}),cfg,cache:true});
  assert.deepEqual(labels(next.r),tags);
  assert.deepEqual(next.calls.map(c=>[c.tasks,c.segmentation]),[[["pos"],words]]);
});

test("混合模式不移植纯模型符号标签",async()=>{
  const request=req({mode:"hybrid"});
  const {r,calls}=await run({tokens:tuple(words,tags),posLabels:tags,keywords:["增长"]},{request});
  assert.deepEqual(labels(r),at(at(tags,3,"PUNCT"),6,"PUNCT"));
  assert.equal(calls.length,1);
});

test("回滚程序保留旧戳但改写分词和词性后，不会跳过冲突校验",async()=>{
  const cfg=config(), literal="重新记录测量数据。";
  const a=["重新","记录","测量数据","。"], b=["重新","记录","测量","数据","。"];
  const aTags=["ADV","VERB","NOUN","PUNCT"], bTags=["ADV","VERB","ADJ","NOUN","PUNCT"];
  const request=req({text:literal,tasks:["pos","keywords","paragraphs"]});
  const warm=await run({tokens:tuple(a,aTags),keywords:["数据"]},{request,cfg,cache:true});
  assert.deepEqual(labels(warm.r),aTags);
  const path=resolve(runtime,"annotation-cache",cacheIdentity(cfg,literal)+".model.json");
  const entry=JSON.parse(await readFile(path,"utf8"));
  assert.equal(typeof entry.posEvidenceRows,"string");
  const sibling=await run({segmentation:b,keywords:["数据"]},{request,cfg});
  // Production rollback ignores the new stamp key when overwriting rows.
  entry.segmentation=b.map(itemText=>({itemText}));
  entry.pos=b.map((itemText,tokenIndex)=>({itemText,tokenIndex,label:bTags[tokenIndex]}));
  await writeFile(path,JSON.stringify(entry));
  const refused=await run({posLabels:bTags,pos_labels:at(bTags,2,"VERB")},
    {request,cfg,cache:true,previousResponse:sibling.r});
  assert.equal(refused.r.layers.pos.error.code,"invalidPos");
  assert.deepEqual(refused.calls.map(({tasks,segmentation})=>[tasks,segmentation]),[[["pos"],b]]);
  for(const k of ["segmentation","keywords","paragraphs"])
    assert.deepEqual(refused.r.layers[k],sibling.r.layers[k]);
  const after=JSON.parse(await readFile(path,"utf8"));
  assert.ok(!Object.hasOwn(after,"posEvidenceRows"));
  const good=await run({posLabels:bTags},{request,cfg,cache:true,previousResponse:sibling.r});
  const reused=await run(null,{request,cfg,cache:true,previousResponse:sibling.r});
  assert.deepEqual(labels(good.r),bTags);
  assert.deepEqual(labels(reused.r),bTags);
});
