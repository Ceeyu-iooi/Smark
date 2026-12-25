import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {draftLocalSentimentReview,reviewLocation} from "../src/annotationPresentation.js";
test("read-only local review is exact, current and cannot leak between revisions",()=>{
 const text="🌱。会议已经召开。未知文字。会议已经召开。";
 const hash=createHash("sha256").update(text).digest("hex");
 const doc={id:"d",currentRevisionId:"r",revision:{textBody:text,textHash:hash}};
 const job={id:"j",documentId:"d",revisionId:"r",state:"partialFailure",request:{requestId:"q",text,mode:"local"},response:{requestId:"q",revisionId:"r",textHash:hash,textLength:Array.from(text).length,execution:{mode:"local",networkCalls:0},layers:{sentiment:{status:"failed",result:null,error:{code:"localNoEvidence"}}},localSentimentReview:{source:"local-sentence-review",revisionId:"r",textHash:hash,rows:[
  {itemText:"🌱。",occurrence:0,start:0,end:2,label:null},
  {itemText:"会议已经召开。",occurrence:0,start:2,end:9,label:"NEUTRAL"},
  {itemText:"未知文字。",occurrence:0,start:9,end:14,label:null},
  {itemText:"会议已经召开。",occurrence:1,start:14,end:21,label:"NEUTRAL"},
 ]}}};
 const options={historical:false,canAnnotate:true};
 const review=draftLocalSentimentReview(doc,job,options);
 assert.equal(review.suggested,2);assert.equal(review.unresolved,2);
 assert.deepEqual(reviewLocation(text,review.rows[3]),{start:14,end:21,text:"会议已经召开。"});
 assert.equal(job.response.layers.sentiment.result,null);
 for(const mutate of [j=>j.request.mode="hybrid",j=>j.response.localSentimentReview.rows[1].start++,j=>j.response.localSentimentReview.rows[3].occurrence=0,j=>j.response.localSentimentReview.rows[1].label="OTHER",j=>j.response.localSentimentReview.rows.splice(2,1),j=>j.response.localSentimentReview.textHash="bad",j=>j.state="running",j=>j.response.layers.sentiment.status="success"]){
   const bad=structuredClone(job);mutate(bad);assert.equal(draftLocalSentimentReview(doc,bad,options),null);
 }
 assert.equal(draftLocalSentimentReview({...doc,currentRevisionId:"different"},job,options),null);
 assert.equal(draftLocalSentimentReview(doc,job,{...options,historical:true}),null);
 assert.equal(draftLocalSentimentReview(doc,job,{...options,canAnnotate:false}),null);
});
