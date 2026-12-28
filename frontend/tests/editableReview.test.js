import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {draftFromReceipt,reviewFromSnapshot,mergeCandidateDraft,publishableLayers,sourceSelection,sentenceRanges} from "../src/editableReview.js";
const text="🌱喜欢。\r\n 未知？🌱喜欢。",revision={id:"r",textBody:text,textHash:createHash("sha256").update(text).digest("hex")};
const ranges=sentenceRanges(text);
const canon=(start,end,label)=>({itemId:"id"+start,itemText:Array.from(text).slice(start,end).join(""),label,spans:[{start,end,surfaceText:Array.from(text).slice(start,end).join("")}]});
function make(){
 const doc={id:"doc",currentRevisionId:"r",revision};
 const fail={status:"failed",result:null};
 const job={id:"j",documentId:doc.id,revisionId:"r",state:"partialFailure",request:{requestId:"q",revisionId:"r",text,mode:"hybrid",tasks:["intent","sentiment","pos","ner"]},
 response:{revisionId:"r",requestId:"q",textHash:revision.textHash,textLength:Array.from(text).length,execution:{mode:"hybrid"},layers:{segmentation:fail,pos:fail,intent:fail,sentiment:fail,ner:{status:"success",result:{items:[]}}},editableDraft:{
 revisionId:"r",textHash:revision.textHash,tasks:{
  sentiment:{source:"local",items:[canon(ranges[0].start,ranges[0].end,"POSITIVE"),canon(ranges[2].start,ranges[2].end,"POSITIVE")],issues:[{...ranges[1],reason:"missingSentence"}]},
  intent:{source:"manual",items:[],issues:[{...ranges[0],reason:"unresolvedLayer"}]},
  pos:{source:"manual",items:[],issues:[{...ranges[0],reason:"dependencyUnavailable"}]},
  segmentation:{source:"manual",items:[],issues:[{...ranges[1],reason:"unresolvedLayer"}]}
 }}}};
 return {doc,job};
}
test("candidate review accepts implied segmentation, duplicate sentence occurrences and no invented labels",()=>{
 const {doc,job}=make(),d=draftFromReceipt(doc,job);
 assert.deepEqual(Object.keys(d.reviewState.tasks),["sentiment","intent","pos","segmentation"]);
 assert.deepEqual(d.raw.sentiment.map(x=>x.occurrence),[0,1]);assert.deepEqual(d.raw.intent,[]);
 assert.equal(d.reviewState.tasks.sentiment.issues[0].reviewed,false);
 assert.deepEqual(sourceSelection(text,ranges[2].start,ranges[2].end),{itemText:"🌱喜欢。",occurrence:1});
 assert.equal(sourceSelection(text,-1,2),null);
 const base=mergeCandidateDraft(doc,job,d);
 const publish=publishableLayers(base,text,d.reviewState);
 assert.deepEqual(Object.keys(publish.layers).sort(),["ner","sentiment"]);
 assert.deepEqual(publish.omitted.sort(),["intent","segmentation"]);
});
test("save and reopen on the same source never resets reviewed flags or reimports old candidate",()=>{
 const {doc,job}=make(),d=draftFromReceipt(doc,job);d.reviewState.tasks.sentiment.issues[0].reviewed=true;
 doc.snapshot={revisionId:"r",reviewState:d.reviewState,layers:{sentiment:{status:"success",result:{items:[]}}}};
 assert.equal(draftFromReceipt(doc,job),null);
 assert.equal(reviewFromSnapshot(doc).tasks.sentiment.issues[0].reviewed,true);
});
test("wrong identity, issue outside source or unsupported task rejects sidecar; malformed candidate stays empty with real issues",()=>{
 for(const mutate of [
  ({job})=>job.response.textHash="wrong",({job})=>job.response.editableDraft.tasks.intent.issues[0].end++,
  ({job})=>job.response.editableDraft.tasks.intent.issues[0].reason="madeUp",
  ({job})=>job.response.editableDraft.tasks.fake=job.response.editableDraft.tasks.intent]){
  const f=make();mutate(f);assert.equal(draftFromReceipt(f.doc,f.job),null);
 }
 const f=make();f.job.response.editableDraft.tasks.sentiment.items[0].label="BAD";
 const d=draftFromReceipt(f.doc,f.job);assert.deepEqual(d.raw.sentiment,[]);assert.equal(d.reviewState.tasks.sentiment.issues.length,1);
});
test("allow incomplete semantic and sentiment manual publication and omit only invalid structural dependency layers",()=>{
 const l={segmentation:[{itemText:"🌱"}],pos:[{tokenIndex:0,label:""}],paragraphs:[{itemText:"🌱"}],semantic:[{itemText:"喜欢",label:"TOPIC",occurrence:0}]};
 const published=publishableLayers(l,text,null);
 assert.deepEqual(Object.keys(published.layers),["semantic"]);
 assert.deepEqual(published.omitted,["segmentation","pos","paragraphs"]);
});

test("PR121 stored partialSpeech review derives authentic missing-only issue and editable rows without new inference",()=>{
 const {doc,job}=make();
 delete job.response.editableDraft;
 job.response.partialSpeechReview={revisionId:"r",textHash:revision.textHash,tasks:{sentiment:{source:"local",
   items:[canon(ranges[0].start,ranges[0].end,"POSITIVE"),canon(ranges[2].start,ranges[2].end,"POSITIVE")],missing:[ranges[1]]}}};
 let out=draftFromReceipt(doc,job);
 assert.deepEqual(out.reviewState.tasks.sentiment.issues,[{...ranges[1],reason:"missingSentence",reviewed:false}]);
 assert.equal(out.raw.sentiment.length,2);
 job.response.partialSpeechReview.tasks.sentiment.items.push(canon(ranges[1].start,ranges[1].end,"NEUTRAL"));
 job.response.partialSpeechReview.tasks.sentiment.missing=[];
 out=draftFromReceipt(doc,job);assert.equal(out.raw.sentiment.length,3);assert.ok(out.reviewState.tasks.sentiment.issues.every(i=>i.reason==="unverifiedCandidate"));
});
