import test from "node:test";
import assert from "node:assert/strict";
import {enrichLocalOpinion} from "./localOpinion.js";
import {localSentimentItems} from "./localSentiment.js";
import {annotate} from "./agent.js";
import {makeLocalSentimentReview} from "./localSentimentReview.js";
const req=text=>({requestId:"round15",revisionId:"r",text,mode:"local",tasks:["sentiment","paragraphs"]});
function enabled(t){
 for(const key of ["SEMANOTE_DUAL_NLP","SEMANOTE_UIE_HINTS"]){
  const old=process.env[key];process.env[key]="1";
  t.after(()=>old===undefined?delete process.env[key]:process.env[key]=old);
 }
}
test("long local-only plan preserves independent sentence polarity and duplicate source spans",async t=>{
 enabled(t);
 const text="会议已经召开。课程已经开始。项目已经完成。软件已经更新。列车已经出发。活动已经结束。味道太咸了。味道太咸了。";
 const calls=[];
 const nlp=await enrichLocalOpinion(req(text),null,null,async s=>{calls.push(s);return {opinion:["NEGATIVE",.99]};});
 assert.deepEqual(calls,["味道太咸了。"]);
 const rows=localSentimentItems(text,{...nlp,localOnly:true});
 assert.deepEqual(rows.map(row=>row.label),[...Array(6).fill("NEUTRAL"),"NEGATIVE","NEGATIVE"]);
 assert.equal(rows.at(-1).spans[0].start,text.lastIndexOf("味道"));
 for(const mode of ["hybrid","model"])assert.equal(await enrichLocalOpinion({...req(text),mode},null,null,()=>assert.fail("must not probe")),null);
 assert.equal(await enrichLocalOpinion(req(text+"某某甲乙。"),null,null,()=>assert.fail("unknown prevents automatic completion")),null);
 assert.equal(await enrichLocalOpinion(req("会议已经召开。".repeat(20)+"味道太咸了。"),null,null,()=>assert.fail("cap")),null);
});
test("an optional worker failure cannot erase independent correct advice or publish partial rows",async t=>{
 enabled(t);
 const text="会议已经召开。味道太咸了。某某甲乙。配送一直等不到。客户说服务很好。味道太咸了。";
 const request=req(text),response=await annotate(request,null,{mode:"local",useCache:false});
 const calls=[];
 const draft=await makeLocalSentimentReview(request,response,null,{analyze:async s=>{
  calls.push(s);
  if(s==="味道太咸了。")throw new Error("worker timeout");
  return {opinion:["NEGATIVE",.99]};
 }});
 assert.deepEqual(calls,["味道太咸了。","配送一直等不到。"]);
 assert.deepEqual(draft.rows.map(r=>r.label),["NEUTRAL",null,null,"NEGATIVE",null,null]);
 assert.equal(response.layers.sentiment.status,"failed");
 assert.equal(response.layers.sentiment.result,null);
 assert.equal(response.layers.paragraphs.status,"success");
 for(const row of draft.rows)assert.equal(Array.from(text).slice(row.start,row.end).join(""),row.itemText);
});
