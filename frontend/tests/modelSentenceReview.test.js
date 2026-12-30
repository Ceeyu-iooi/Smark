import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {partialSpeechReviews,modelSentenceReviews} from "../src/partialSpeech.js";
import {draftFromReceipt} from "../src/editableReview.js";
const text="🌊云开。雨停。🌊云开。", textHash=createHash("sha256").update(text).digest("hex");
const doc={id:"d",currentRevisionId:"r",revision:{textBody:text,textHash}};
const id={requestId:"j",revisionId:"r"};
const part={source:"model",missing:[{start:0,end:4},{start:4,end:7}],
  items:[{itemId:"1",itemText:"🌊云开。",label:"OTHER",spans:[{start:7,end:11,surfaceText:"🌊云开。"}]}]};
const job={id:"j",documentId:"d",revisionId:"r",state:"failed",
  request:{...id,text,mode:"model",tasks:["intent"]},response:{...id,textHash,textLength:11,
    status:"failed",offsetUnit:"unicodeCodePoint",execution:{mode:"model",networkCalls:1},
    layers:{intent:{status:"failed",result:null}},modelSentenceReview:{textHash,revisionId:"r",tasks:{intent:part}}}};
const access={historical:false,canAnnotate:true};
test("pure-model sentence checks show the exact repeated occurrence, stay outside manual drafts",()=>{
  const before=structuredClone(job);
  const [review]=modelSentenceReviews(doc,job,access);
  assert.deepEqual(review.rows.map(r=>[r.start,r.end,r.label]),[[0,4,null],[4,7,null],[7,11,"OTHER"]]);
  assert.deepEqual(partialSpeechReviews(doc,job,access),{});
  assert.equal(draftFromReceipt(doc,job,access),null);
  assert.deepEqual(job,before);
});
test("stale, switched route, unprivileged, changed or misaligned data cannot be shown",()=>{
  for(const edit of [j=>j.request.mode="local",j=>j.response.execution.mode="hybrid",j=>j.request.text+=" ",
    j=>j.response.requestId="other",j=>j.response.modelSentenceReview.textHash="x",j=>j.documentId="e",
    j=>j.response.revisionId="old",j=>j.response.status="success",j=>j.response.layers.intent.status="success",
    j=>j.response.modelSentenceReview.tasks.intent.items[0].spans[0].start=8,
    j=>j.response.modelSentenceReview.tasks.intent.source="hybrid",j=>j.response.modelSentenceReview.tasks.intent.missing.pop(),
    j=>j.response.modelSentenceReview.tasks.intent.items[0].label="UNKNOWN",j=>j.response.editableDraft={}]){
    const j=structuredClone(job);edit(j);assert.deepEqual(modelSentenceReviews(doc,j,access),[]);
  }
  for(const context of [{historical:true,canAnnotate:true},{canAnnotate:false}]){
    assert.deepEqual(modelSentenceReviews(doc,job,context),[]);
  }
});
test("only checked missing positions receive gap explanations, old reviews stay usable",()=>{
 const j=structuredClone(job);
 const item=j.response.modelSentenceReview.tasks.intent.items[0];
 item.spans[0].start=0;item.spans[0].end=4;
 j.response.modelSentenceReview.tasks.intent.missing=[{start:4,end:7},{start:7,end:11}];
 const gaps=[{start:4,end:7,code:"missingField"},{start:7,end:11,blockStart:0,blockEnd:11,expected:1,returned:0,code:"ordinalConflict"}];
 j.response.execution.modelSentenceGaps={intent:gaps};
 const [part]=modelSentenceReviews(doc,j,access);
 assert.deepEqual(part.rows.map(x=>x.gap),[undefined,"这一块的回包缺少本层字段","本块中原句在第 2 处，回包指向第 1 处"]);
 assert.equal(part.explanation,"1 句所在分块未返回意图字段，1 句的出现序号与原文冲突。另有 1 句可逐句核对");
 for(const edit of [g=>g[0].start=0,g=>g.pop(),g=>g.reverse(),g=>g[1].expected=3,g=>g[1].returned=1,
   g=>g[1].blockStart=4,g=>g[1].label="INFORM",g=>g[0].code="other"]){
   const bad=structuredClone(j);edit(bad.response.execution.modelSentenceGaps.intent);
   const [review]=modelSentenceReviews(doc,bad,access);
   assert.equal(review.explanation,undefined);assert(review.rows.every(r=>r.gap===undefined));
   assert.equal(review.covered,1);assert.equal(review.missing,2);
 }
});
import {draftRoleOccurrenceOptions} from "../src/annotationPresentation.js";
import {annotate} from "../../agent/agent.js";
test("word-supported alternatives need an unmodified successful segmentation on the same job",async()=>{
 const words=["🌗","禾灯行","回收","清单","，","清单","留存","。"];
 const q={...id,text:words.join(""),mode:"model",tasks:["segmentation","events"]};
 const config={id:"fixture",model:"test",timeoutSeconds:10,baseUrl:"https://example.org/v1",apiKey:"fixture"};
 const response=await annotate(q,config,{mode:"model",useCache:false,modelReview:true,providerCall:async()=>({log:{},payload:{
  tokens:words.map(w=>[w,"NOUN"]),events:[[0,"回收",JSON.stringify({subject:["禾灯行"],object:["清单"]})]]
 }})});
 const current={...doc,revision:{textBody:q.text,textHash:response.textHash}};
 const j={...job,request:q,response,state:response.status};
 const check=x=>draftRoleOccurrenceOptions(current,x,access);
 const rows=check(j);assert.equal(rows.length,1);assert.equal(rows[0].roles[1].options.length,2);
 for(const edit of [v=>v.response.layers.segmentation.status="failed",v=>v.request.tasks=["events"],
   v=>v.response.layers.segmentation.result.items[5].spans[0].start++,
   v=>v.response.layers.segmentation.result.items[5].itemText="错",
   v=>v.response.roleOccurrenceReview.tasks.events[0].roles[1].options.pop(),v=>v.request.mode="hybrid"]){
   const changed=structuredClone(j);edit(changed);assert.deepEqual(check(changed),[]);
 }
});
