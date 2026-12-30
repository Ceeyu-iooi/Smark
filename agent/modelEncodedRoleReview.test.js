import {test} from "node:test";
import assert from "node:assert/strict";
import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";
import {exactRoleOccurrenceReview} from "./roleOccurrenceReview.js";

const text="🌾禾灯行核对清单。禾灯行核对清单。";
const roles={subject:["禾灯行"],object:["清单"]};
const event=()=>[1,"核对",JSON.stringify(roles)];
const config={id:"fixture",apiKey:"fixture",model:"fixture",baseUrl:"https://example.org/v1",timeoutSeconds:10};
async function run(edit=()=>{},mode="model",body=text,repair=null){
  const q={requestId:"encoded",revisionId:"v",text:body,tasks:["keywords","events"],mode,autoRepair:Boolean(repair)};
  let calls=0;
  const r=await annotate(q,config,{mode,useCache:false,modelReview:true,autoRepair:Boolean(repair),providerCall:async()=>{
    const payload=calls++?repair:{keywords:["清单"],events:[event()]};
    if(calls===1)edit(payload,payload.events[0]);return {payload,log:{}};
  }});
  validateResponse(q,r);return {q,r,calls};
}
test("a model event with stringified roles stays failed and exposes only its cited sentence's two literal positions",async()=>{
  const {r,q,calls}=await run();assert.equal(calls,1);
  assert.equal(r.layers.events.status,"failed");assert.equal(r.layers.events.error.code,"invalidRoles");
  assert.equal(r.layers.events.result,null);assert.equal(r.layers.keywords.status,"success");
  assert.equal(r.execution.assertionDiagnostics.events.verified,0);
  const [entry]=r.roleOccurrenceReview.tasks.events;
  assert.equal(entry.reason,"invalidRoles");assert.equal(entry.citation.start,9);
  assert.deepEqual(entry.roles.map(x=>[x.role,x.kind,x.options[0].start,x.options[0].end,x.options[0].occurrence]),
    [["subject","uniqueInCitation",9,12,1],["object","uniqueInCitation",14,16,1]]);
  assert(!exactRoleOccurrenceReview(entry,text));
  for(const edit of [e=>e.citation.start=0,e=>e.label="虚报",e=>e.roles.reverse(),e=>e.roles[0].itemText="云店",
     e=>e.roles[0].options[0].start=1,e=>e.roles.splice(1,1),e=>e.roles[1].selectedStarts=[14]]){
    const d=structuredClone(r);edit(d.roleOccurrenceReview.tasks.events[0]);
    assert.throws(()=>validateResponse(q,d),{code:"invalidRoleReview"});
  }
});
test("malformed, duplicated, multi-role, out-of-sentence, ambiguous and conflicting encodings remain unavailable",async()=>{
 const bad=[
   '{"subject":["禾灯行"],"object":["清单"]', '{"subject":["他"],"subject":["禾灯行"],"object":["清单"]}',
   JSON.stringify(JSON.stringify(roles)),JSON.stringify({...roles,location:["这里"]}),JSON.stringify({...roles,subject:"禾灯行"}),
   JSON.stringify({...roles,object:["清单","清单"]}),JSON.stringify({...roles,object:["禾灯"]}),
   JSON.stringify({...roles,object:["无此词"]}),JSON.stringify({...roles,object:[1]}),
   JSON.stringify({...roles,object:[{itemText:"清单",occurrences:[0]}]}),JSON.stringify({...roles,subject:["🌾"]}),
   '{"__proto__":["禾灯行"],"object":["清单"]}',JSON.stringify({...roles,object:["清".repeat(2048)]})
 ];
 for(const edit of [...bad.map(s=>(p,r)=>r[2]=s),(p,r)=>r[1]="借款",(p,r)=>r.push("tail"),(p,r)=>r[0]="1",p=>p.evidence=["证据"]]){
   const {r}=await run(edit);assert.equal(r.roleOccurrenceReview,undefined);assert.equal(r.layers.events.status,"failed");
 }
 const {r}=await run(()=>{},"model","示例。禾灯行核对清单，清单留存。");
 assert.equal(r.roleOccurrenceReview,undefined);
});
test("shared mode, existing role switch and a later complete repair stay separate",async()=>{
 const h=await run(()=>{},"hybrid");assert.equal(h.r.roleOccurrenceReview,undefined);
 const old=process.env.SMARK_ROLE_POSITION_REVIEW;
 try{
   process.env.SMARK_ROLE_POSITION_REVIEW="0";
   const {r}=await run();assert.equal(r.roleOccurrenceReview,undefined);
 }finally{if(old===undefined)delete process.env.SMARK_ROLE_POSITION_REVIEW;else process.env.SMARK_ROLE_POSITION_REVIEW=old}
 const f=await run(()=>{},"model",text,{events:[[1,"核对",roles]]});
 assert.equal(f.calls,2);assert.equal(f.r.layers.events.status,"success");assert.equal(f.r.roleOccurrenceReview,undefined);
});
test("a full encoded prefix cannot displace an ordinary later ambiguous position",async()=>{
 const s=Array.from({length:14},(_,i)=>"禾灯行核对清单"+i+"。").join("")+"禾灯行核对清单，禾灯行核对清单。";
 const baseline=await run(p=>{p.events=[[14,"核对",roles]]},"model",s);
 assert.equal(baseline.r.layers.events.error.code,"ambiguousRole");
 const {r}=await run(p=>{p.events=Array.from({length:14},(_,i)=>[i,"核对",JSON.stringify(roles)]);p.events.push([14,"核对",roles])},"model",s);
 assert.equal(r.layers.events.status,"failed");
 const rows=r.roleOccurrenceReview.tasks.events;assert.equal(rows.length,12);
 assert.deepEqual(rows.filter(x=>x.reason==="ambiguousRole"),baseline.r.roleOccurrenceReview.tasks.events);
});

const indexedWords=["🌗","禾","灯行","回收","清单","，","清单","留存","。"];
const repeatTasks=["segmentation","events"];
async function withTokens(words=indexedWords,edit=()=>{},mode="model",tasks=repeatTasks){
  const q={requestId:"encoded-positions",revisionId:"v",text:indexedWords.join(""),mode,tasks};
  const r=await annotate(q,config,{mode,useCache:false,modelReview:true,providerCall:async()=>{
    const p={tokens:words.map(w=>[w,"NOUN"]),events:[[0,"回收",JSON.stringify(roles)]]};
    edit(p);return {payload:p,log:{}};
  }});
  validateResponse(q,r);return {q,r};
}
test("every ambiguous encoded option needs the original complete word, with no automatic event",async()=>{
  const {r,q}=await withTokens();
  assert.equal(r.layers.segmentation.status,"success");assert.equal(r.layers.events.status,"failed");
  assert.equal(r.layers.events.result,null);assert.equal(r.layers.events.error.code,"invalidRoles");
  assert.equal(r.execution.assertionDiagnostics.events.verified,0);
  const [row]=r.roleOccurrenceReview.tasks.events;
  assert.equal(row.roles[1].kind,"multipleInCitation");
  assert.deepEqual(row.roles[1].options.map(o=>[o.start,o.end,o.occurrence]),[[6,8,0],[9,11,1]]);
  assert.deepEqual(row.roles[1].selectedStarts,[]);
  assert(!exactRoleOccurrenceReview(row,q.text,true));
  assert(!exactRoleOccurrenceReview(row,q.text,false,r.layers.segmentation));
  assert(exactRoleOccurrenceReview(row,q.text,true,r.layers.segmentation));
  for(const edit of [e=>e.roles[1].options.pop(),e=>e.roles[1].options.reverse(),
    e=>e.roles[1].selectedStarts=[6],e=>e.roles[1].options[0].start++,e=>e.roles[1].omitted=1]){
    const copy=structuredClone(r);edit(copy.roleOccurrenceReview.tasks.events[0]);
    assert.throws(()=>validateResponse(q,copy),{code:"invalidRoleReview"});
  }
});
test("one partial, overlapping, altered or unknown option suppresses the entire encoded check",async()=>{
  for (const words of [
    ["🌗","禾灯行","回收","清","单","，","清单","留存","。"],
    ["🌗","禾灯行","回收","清单","，","清单留存","。"],
    ["🌗","禾灯行回收","清单","，","清单","留存","。"],
    ["🌗","禾灯行","回收","清单","，","清单","留存","错","。"]]){
    const {r}=await withTokens(words);assert.equal(r.roleOccurrenceReview,undefined);
    assert.equal(r.layers.events.status,"failed");
  }
  for(const edit of [
    p=>p.events[0][2]=JSON.stringify({subject:["清单"],object:["清单"]}),
    p=>p.events[0][2]=JSON.stringify({subject:["回收"],object:["清单"]}),
    p=>p.events[0][2]=JSON.stringify({subject:["禾灯行"],object:["缺词"]}),
    p=>p.events[0][2]=JSON.stringify({subject:["禾灯行"],object:["清单"],extra:0}),
    p=>p.events[0][1]="清单",p=>p.evidence=[],
    p=>p.events[0][2]='{"subject":["禾灯行"],"object":["清单"],"object":["清单"]}',
  ]){
    const {r}=await withTokens(indexedWords,edit);assert.equal(r.roleOccurrenceReview,undefined);
  }
  for(const [mode,tasks] of [["hybrid",repeatTasks],["model",["events"]]]){
    const {r}=await withTokens(indexedWords,()=>{},mode,tasks);assert.equal(r.roleOccurrenceReview,undefined);
  }
});
