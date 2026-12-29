import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {partialSpeechReviews, partialDraftBase, speechDraftItems, speechDraftCoverage} from "../src/partialSpeech.js";
import {annotationRetryPlan, reviewLocation} from "../src/annotationPresentation.js";
const text = " 🌱好。\r\n 疑问？ ”🌱好。🌱好。";
const hash = createHash("sha256").update(text).digest("hex");
const qs = {historical:false,canAnnotate:true};
const pieces = [[1,4,"🌱好。"],[7,10,"疑问？"],[11,15,"”🌱好。"],[15,18,"🌱好。"]];
function item(index,label) {
  const [start,end,itemText]=pieces[index];return {itemId:"a"+index,itemText,label,spans:[{start,end,surfaceText:itemText}]};
}
function fixture(mode="hybrid") {
  const doc={id:"d",currentRevisionId:"v",revision:{textBody:text,textHash:hash}};
  const tasks=["intent","sentiment","ner"], id="req";
  const failed={status:"failed",result:null,error:{code:"localNoEvidence"}};
  const job={id,documentId:"d",revisionId:"v",state:"partialFailure",
    request:{requestId:id,revisionId:"v",tasks,text,mode},response:{
    requestId:id,revisionId:"v",textLength:Array.from(text).length,textHash:hash,execution:{mode,networkCalls:mode==="local"?0:1},
    layers:{intent:structuredClone(failed),sentiment:structuredClone(failed),ner:{status:"success",result:{items:[]}}},
    partialSpeechReview:{revisionId:"v",textHash:hash,tasks:Object.fromEntries(["intent","sentiment"].map((k,i)=>[k,{
      source:mode==="local"?"local":i?"hybrid":"model",items:[item(3,i?"POSITIVE":"INFORM"),item(0,i?"NEGATIVE":"REQUEST")],
      missing:pieces.slice(1,3).map(([start,end])=>({start,end}))}]))}}};
  return {doc,job};
}
test("local/hybrid receipts preserve repeated exact emoji sentences independently of missing sentences and job status",()=>{
  for(const mode of ["local","hybrid"]){
    const {doc,job}=fixture(mode), before=structuredClone(job);
    const {intent,sentiment}=partialSpeechReviews(doc,job,qs);
    assert.equal(intent.covered,2);assert.equal(sentiment.missing,2);assert.equal(intent.total,4);
    assert.deepEqual(intent.rows.map(x=>x.label),["REQUEST",null,null,"INFORM"]);
    assert.deepEqual(speechDraftItems(intent).map(x=>x.occurrence),[0,2]); // inside the quoted longer sentence counts too
    assert.deepEqual(reviewLocation(text,intent.rows[3]),{start:15,end:18,text:"🌱好。"});
    assert.equal(speechDraftCoverage(intent,speechDraftItems(intent)).missing,2);
    const complete=[...speechDraftItems(intent),...intent.rows.filter(x=>x.label===null).map(x=>({...x,label:"QUESTION"}))];
    assert.equal(speechDraftCoverage(intent,complete).missing,0);
    assert.equal(speechDraftCoverage(intent,[...speechDraftItems(intent),{...intent.rows[1],label:"NEUTRAL"}]).missing,2);
    assert.equal(annotationRetryPlan(job,[]).summary.includes("意图"),true);
    assert.deepEqual(job,before);
  }
});
test("even complete exact review coverage on a failed layer does not change authoritative layer state",()=>{
 const {doc,job}=fixture(), entry=job.response.partialSpeechReview.tasks.intent;
 entry.items.push(item(1,"QUESTION"),item(2,"INFORM"));entry.missing=[];
 assert.equal(partialSpeechReviews(doc,job,qs).intent.missing,0);assert.equal(job.response.layers.intent.status,"failed");
});
test("reject wrong identities or mode; no review for archived/history or without annotate permission",()=>{
 for(const mutate of [
   ({doc})=>doc.id="x",({doc})=>doc.currentRevisionId="x",({doc})=>doc.revision.textHash="x",({doc})=>doc.archived=true,
   ({job:j})=>j.revisionId="x",({job:j})=>j.request.revisionId="x",({job:j})=>j.response.revisionId="x",
   ({job:j})=>j.request.requestId="x",({job:j})=>j.response.partialSpeechReview.textHash="x",({job:j})=>j.request.text+="。",
   ({job:j})=>j.response.textLength++,({job:j})=>j.response.execution.mode="local",({job:j})=>j.state="running"]){
   const f=fixture();mutate(f);assert.deepEqual(partialSpeechReviews(f.doc,f.job,qs),{});
 }
 const f=fixture();for(const o of [{historical:true},{canAnnotate:false}])assert.deepEqual(partialSpeechReviews(f.doc,f.job,{...qs,...o}),{});
});
test("reject forged labels, duplicates, partial overlaps, source text/offset mismatch and false coverage for one layer without suppressing the other",()=>{
 for(const mutate of [
   (p)=>p.items[0].label="NEUTRAL",p=>p.items[0].spans[0].start--,p=>p.items[0].spans[0].end--,
   p=>p.items[0].itemText="编造。",p=>p.items[0].spans[0].surfaceText="编造。",p=>p.items[0].spans.push(p.items[0].spans[0]),
   p=>p.items[0].itemId=p.items[1].itemId,p=>p.missing[0]=p.missing[1],p=>p.missing[0]=p.items[0].spans[0],
   p=>p.missing.pop(),p=>p.items=[],p=>p.source="unverified"]){
   const {doc,job}=fixture();mutate(job.response.partialSpeechReview.tasks.intent);const r=partialSpeechReviews(doc,job,qs);
   assert.equal(r.intent,undefined);assert.equal(r.sentiment.covered,2);
 }
 const f=fixture("local");f.job.response.partialSpeechReview.tasks.intent.source="model";
 assert.equal(partialSpeechReviews(f.doc,f.job,qs).intent,undefined);
});
test("merge only compatible saved and candidate layers, refuse overwrites and outdated snapshots",()=>{
 const {doc,job}=fixture();doc.snapshot={revisionId:"v",layers:{keywords:{status:"success",result:{items:[{itemText:"好"}]}}}};
 const b=partialDraftBase(doc,job,"intent");assert.deepEqual(b,{keywords:[{itemText:"好"}],ner:[]});
 doc.snapshot.layers.ner={status:"success",result:{items:[item(0,"PERSON")]}};assert.equal(partialDraftBase(doc,job,"intent"),null);
 delete doc.snapshot.layers.ner;doc.snapshot.layers.intent={status:"success",result:{items:[]}};assert.equal(partialDraftBase(doc,job,"intent"),null);
 delete doc.snapshot.layers.intent;doc.snapshot.revisionId="old";assert.equal(partialDraftBase(doc,job,"intent"),null);
});
