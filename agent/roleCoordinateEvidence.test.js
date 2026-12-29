import test from "node:test";
import assert from "node:assert/strict";
import {annotate} from "./agent.js";
import {positions,validateResponse} from "./contract.js";
const flag="SEMANOTE_ROLE_POSITION_CHECK";
const config={id:"fixture",apiKey:"not-a-key",model:"fixture",baseUrl:"https://example.invalid/v1",timeoutSeconds:10};
const ref=(itemText,...occurrences)=>({itemText,occurrences});
const relation=(itemText,label,subject,object)=>({itemText,label,subject,object});
const event=(itemText,label,roles)=>({itemText,label,roles});
const simple=(t,k,s,o)=>({relations:[relation(t,k,s,o)],events:[event(t,k,{subject:[s],object:[o]})],keywords:["茶"]});
const receipt=(layer)=>layer.result?.items.map(x=>({itemText:x.itemText,label:x.label,spans:x.spans,subject:x.subject?.spans,object:x.object?.spans,roles:x.roles&&Object.fromEntries(Object.entries(x.roles).map(([k,vs])=>[k,vs.map(v=>v.spans)]))}));
async function run(text,payload,{on=true,mode="model"}={}){
 const previous=process.env[flag],request={text,requestId:"synthetic-test",revisionId:"synthetic-v1",tasks:[...Object.keys(payload),"paragraphs"],mode};
 try{
  process.env[flag]=on?"1":"0";
  const result=await annotate(request,config,{mode,useCache:false,localNlp:{engine:"hanlp-portable-1.8.6"},providerCall:async()=>({payload,log:{}})});
  validateResponse(request,result);return result;
 }finally{if(previous===undefined)delete process.env[flag];else process.env[flag]=previous;}
}
test("direct repeated roles: refuse opposite-clause explicit singleton pairing; other layers unchanged",async()=>{
 const a="槐羽社",b="青茶馆",t="🌷"+a+"拜访"+b+"，"+a+"拜访"+b+"。";
 const bad=simple(t,"拜访",ref(a,0),ref(b,1));
 const off=await run(t,bad,{on:false});
 for(const mode of ["model","hybrid"]){
  const result=await run(t,bad,{mode});
  for(const task of ["relations","events"]){
   assert.equal(off.layers[task].status,"success");
   assert.equal(result.layers[task].status,"failed");assert.equal(result.layers[task].error.code,"conflictingSentenceAction");
  }
  for(const task of ["keywords","paragraphs"])assert.deepEqual(receipt(result.layers[task]),receipt(off.layers[task]));
 }
 const good=await run(t,simple(t,"拜访",ref(a,1),ref(b,1)));
 assert.equal(good.layers.relations.status,"success");
 assert.deepEqual(good.layers.relations.result.items[0].subject.spans.map(x=>x.start),[positions(t,a)[1]]);
 assert.deepEqual(good.layers.events.result.items[0].roles.object[0].spans.map(x=>x.start),[positions(t,b)[1]]);
});
test("scoped date/place event: select one complete clause or reject cross-role position",async()=>{
 const time="周三",a="赤苇社",loc="茶语厅",b="纸册",s=time+a+"在"+loc+"交付"+b,t=s+"，"+s+"。";
 const roles=(k)=>({time:[ref(time,k)],location:[ref(loc,1)],subject:[ref(a,1)],object:[ref(b,1)]});
 for(const [k,expected]of [[0,"failed"],[1,"success"]]){
  const out=await run(t,{events:[event(t,"交付",roles(k))],keywords:["茶"]});
  assert.equal(out.layers.events.status,expected);
  if(k===0)assert.equal(out.layers.events.error.code,"conflictingSentenceAction");
  else assert.equal(out.layers.events.result.items[0].roles.time[0].spans[0].start,positions(t,time)[1]);
  assert.equal(out.layers.keywords.status,"success");
 }
});
test("exact disposal grammar and overlapping name surface preserve the chosen occurrence",async()=>{
 const a="茶原社",b="茶原社展厅",s=a+"把"+b+"移交",t=s+"，"+s+"。";
 // Actor appears inside object surface as well; true second actor is occurrence 2.
 const good=await run(t,simple(t,"移交",ref(a,2),ref(b,1)));
 assert.equal(good.layers.relations.status,"success");
 const bad=await run(t,simple(t,"移交",ref(a,0),ref(b,1)));
 for(const task of ["relations","events"])assert.equal(bad.layers[task].error.code,"conflictingSentenceAction");
});
test("preserves explicit cross-sentence and multi-position references, refuses old bare ambiguity/invalid index",async()=>{
 const a="茶榆社",b="暮柳馆",t=a+"接待"+b+"，"+a+"接待"+b+"。";
 const multi=await run(t,simple(t,"接待",ref(a,0,1),ref(b,0,1)));
 assert.equal(multi.layers.relations.status,"success");assert.equal(multi.layers.relations.result.items[0].subject.spans.length,2);
 for(const [from,to,code]of [[a,b,"ambiguousRole"],[ref(a,99),ref(b,0),"invalidRoleOccurrence"]]){
  const out=await run(t,simple(t,"接待",from,to));
  for(const task of ["relations","events"])assert.equal(out.layers[task].error.code,code);
 }
 const s=a+"留下茶册。她后来整理"+b+"。",e="她后来整理"+b+"。",r=await run(s,{relations:[relation(e,"整理",ref(a,0),ref(b,0))],events:[event(e,"整理",{subject:[ref(a,0)],object:[ref(b,0)]})],keywords:["茶"]});
 for(const task of ["relations","events"])assert.equal(r.layers[task].status,"success");
});
