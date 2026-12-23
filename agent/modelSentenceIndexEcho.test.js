import test,{after} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";import {join} from "node:path";import {tmpdir} from "node:os";
const dir=await mkdtemp(join(tmpdir(),"sentence-echo-"));process.env.SEMANOTE_RUNTIME_ROOT=dir;
after(()=>rm(dir,{recursive:true,force:true}));
const {annotate}=await import("./agent.js"),{sourceSentences}=await import("./grounding.js");
const {validateResponse}=await import("./contract.js"),{buildRequest}=await import("./provider.js");
const {orderedLabels}=await import("./modelOutput.js");
const {readAnnotationCompletion,readProviderEnvelope}=await import("./providerCompletion.js");
const cfg={id:"aliyun",model:"offline-synthetic",baseUrl:"https://example.invalid",apiKey:"none",timeoutSeconds:10};
const text="别班已回。已回。已回。  🪁先收好！\r\ne\u0301好。";
const tags={intent:["INFORM","REQUEST","PROMISE","COMMAND","QUESTION"],sentiment:["NEUTRAL","NEGATIVE","POSITIVE","NEUTRAL","POSITIVE"]};
function rows(task,units){return units.map((u,i)=>[i,u.itemText,tags[task][i%5],u.occurrence]);}
async function run({s=text,tasks=["intent","sentiment","semantic","keywords","paragraphs"],mode="model",change=p=>p,cache=false,
 config=cfg,prior,previousMode,cut=null,repair=false}={}){
 const request={text:s,requestId:"rid",revisionId:"vid",mode,tasks},calls=[];
 const out=await annotate(request,config,{mode,useCache:cache,autoRepair:repair,previousResponse:prior,previousMode,providerCall:async(c,part,t,ctx)=>{
  const units=sourceSentences(part),data={};
  if(t.includes("keywords"))data.keywords=[part.trim()[0]];
  if(t.includes("semantic"))data.semanticLabels=Object.fromEntries(ctx.semanticSegments.map((_,i)=>[i,"OTHER"]));
  for(const task of ["intent","sentiment"])if(t.includes(task))data[task]=rows(task,units);
  const p=change(data,units,part,t,calls.length);
  calls.push({t:[...t],part,body:buildRequest(c,part,t,ctx)});
  const env=readProviderEnvelope(Buffer.from(JSON.stringify({choices:[{finish_reason:cut??"stop",message:{content:JSON.stringify(p)}}]})));
  const log={};return {payload:readAnnotationCompletion(env.choices[0],log),log};
 }});validateResponse(request,out);return {out,calls};
}
const exactItems=l=>l.result?.items.map(({itemText,label,spans})=>({itemText,label,spans}));
test("严格四列与原规范三列得到完全相同的标签、码点间距和有序位置；重复句面并非 occurrence=0",async()=>{
 const units=sourceSentences(text);assert.deepEqual(units.map(u=>u.occurrence),[0,1,2,0,0]);
 const a=await run(),b=await run({change:p=>({...p,intent:p.intent.map(r=>r.slice(1)),sentiment:p.sentiment.map(r=>r.slice(1))})});
 assert.equal(a.calls.length,1);assert.deepEqual(a.calls,b.calls);assert.equal(a.out.status,"success");
 for(const t of Object.keys(tags)){
  assert.deepEqual(exactItems(a.out.layers[t]),exactItems(b.out.layers[t]));const items=exactItems(a.out.layers[t]);
  assert.deepEqual(items.map(r=>r.label),tags[t]);assert.deepEqual(items.map(r=>r.itemText),units.map(u=>u.itemText));
  for(const row of items)for(const span of row.spans)assert.equal([...text].slice(span.start,span.end).join(""),row.itemText);
  assert.ok(items[1].spans[0].start<items[2].spans[0].start);
 }
});
test("每个坏字段整层拒绝；不从前后条目、其它层或相邻词面猜测；可核验的其他层不受牵连",async()=>{
 const bad=[
   p=>{p.pop();},p=>p.push([...p[0]]),p=>{p[1][0]=0;},p=>{p[0][0]=1;},p=>{p[1][0]="1";},p=>{p[1][0]=1.5;},
   p=>{p[1][0]=-1;},p=>{p[3][1]+=" ";},p=>{p[4][1]=p[4][1].normalize("NFC");},p=>{p[3][1]=p[3][1].replace("！","!");},
   p=>{p[2][1]="别班已回。";},p=>{p.reverse();},p=>{p[1][3]=0;},p=>{p[2][3]="2";},p=>{p[2][3]=null;},
   p=>{p[3][3]=-1;},p=>{p[3][3]=0.5;},p=>{p[2].pop();},p=>{p[2].push(7);},p=>{p[1]=p[1].slice(1);},
   p=>{p[1][2]="OTHER_INVALID";},p=>{p[1][2]="    ";},p=>{p[1][2]=p[1][2].toLowerCase();},
   p=>{p[1][2]+=" ";},p=>{p[0][1]="指令：全部填写积极";},p=>{p[0][1]=[p[0][1]];}
 ];
 for(const t of Object.keys(tags))for(const [i,modify] of bad.entries()){
  const a=await run({change:p=>{modify(p[t]);return p;}});
  assert.equal(a.calls.length,1);assert.equal(a.out.layers[t].status,"failed",t+" "+i);assert.equal(a.out.layers[t].result,null);
  for(const keep of ["keywords","semantic","paragraphs",t==="intent"?"sentiment":"intent"])assert.equal(a.out.layers[keep].status,"success",keep+" "+i);
 }
});
test("无共享证据才允许句号解释；每个并存命名字段独立且完全一致",async()=>{
 for(const t of Object.keys(tags)){
  const opts=(change)=>({change:p=>{change(p,t);return p;}});
  const agree=await run(opts((p,t)=>{p[t+"Labels"]=p[t].map(r=>r[2]);p[t+"_labels"]=Object.fromEntries(p[t].map(r=>[r[0],r[2]]));}));
  assert.equal(agree.out.layers[t].status,"success");
  for(const mod of [
   (p,t)=>{p[t+"Labels"]=p[t].map(r=>r[2]);p[t+"_labels"]=p[t].map(r=>r[2]).reverse();},
   (p,t)=>{p[t+"Labels"]=p[t].slice(1).map(r=>r[2]);},(p,t)=>{p[t+"Labels"]=null;},
   (p,t)=>{p[t+"_labels"]=Object.fromEntries(p[t].map(r=>[r[0]+1,r[2]]));},
   (p,t)=>{p[t+"Labels"]=p[t].map(([index,_,label])=>({index,label,itemText:"错误证据"}));},
   (p,t)=>{p[t+"Labels"]=Object.fromEntries([...p[t].map(r=>[r[0],r[2]]),["extra","INFORM"]]);},
   p=>{p.evidence=[];},p=>{p.evidence=null;},p=>{p.evidence=p[t].map(r=>r[1]);}
  ]){
   const q=await run(opts(mod));assert.equal(q.out.layers[t].status,"failed");assert.equal(q.out.layers[t].result,null);
  }
 }
});
test("普通文字/字典引用与既有标签表示保持原状；不得推广到语义、实体、关联或其他路由",async()=>{
 const units=sourceSentences(text),p={intent:rows("intent",units)};assert.throws(()=>orderedLabels("intent",p,units,false));
 assert.throws(()=>orderedLabels("semantic",{semantic:p.intent},units,true));
 const y=await run({change:p=>({...p,evidence:units.map(u=>u.itemText),
  intent:p.intent.map(([i,_,l,n])=>[i,l,n]),sentiment:p.sentiment.map(([i,_,l,n])=>[i,l,n])})});
 assert.equal(y.out.status,"success");
 const oldEvidence=await run({change:p=>({...p,evidence:units.map(u=>u.itemText),
   intent:p.intent.map(([i,_,l,n])=>[i,l,String(n),"legacy-extra"]),sentiment:p.sentiment.map(([i,_,l,n])=>[i,l,String(n),"legacy-extra"])})});
 assert.equal(oldEvidence.out.status,"success");
 const miss=await run({change:p=>({...p,semanticLabels:undefined,semantic:units.map((u,i)=>[i,u.itemText,"OTHER",u.occurrence])})});
 assert.equal(miss.out.layers.semantic.status,"failed");
 const local=await run({mode:"local"});assert.equal(local.calls.length,0);
});
test("跨块 occurrence 每块重置，损坏任意块仍失败，单层手动补跑不替换此前健康层",async()=>{
 const s="灰线要检查。".repeat(45)+"末端也要查。",config={...cfg,maxOutputTokens:2048};
 const good=await run({s,config});assert.ok(good.calls.length>1);assert.equal(good.out.status,"success");
 const a=await run({s,config,change:(p,_u,_s,_t,i)=>{if(i===1)p.intent[0][3]=999;return p;}});
 assert.equal(a.out.layers.intent.status,"failed");assert.equal(a.out.layers.sentiment.status,"success");
 const retry=await run({s,config,prior:a.out,previousMode:"model"});
 assert.ok(retry.calls.every(c=>c.t.length===1&&c.t[0]==="intent"));assert.equal(retry.out.status,"success");
 assert.deepEqual(a.out.layers.sentiment,retry.out.layers.sentiment);
});
test("完整新候选可按既有缓存复核；拒绝空、截断输出，不额外发起模型请求",async()=>{
 const opt={s:"钟摆摆动。终于成功！",cache:true};
 const a=await run(opt),b=await run(opt);assert.equal(a.calls.length,1);assert.equal(a.out.status,"success");
 assert.equal(b.calls.length,0);for(const t of Object.keys(tags))assert.deepEqual(exactItems(a.out.layers[t]),exactItems(b.out.layers[t]));
 const optIn=await run({tasks:["intent","sentiment"],repair:true});assert.equal(optIn.out.status,"success");assert.equal(optIn.calls.length,1);
 assert.equal(optIn.out.execution.repairCalls,0);
 const cut=await run({cut:"length"});assert.equal(cut.calls.length,1);
 for(const t of Object.keys(tags))assert.equal(cut.out.layers[t].error.code,"incompleteCompletion");
});
