import test from "node:test";
import assert from "node:assert/strict";
import {annotate,manual} from "./agent.js";
import {validateResponse} from "./contract.js";
import {makeLocalSentimentReview,exactLocalSentimentReview} from "./localSentimentReview.js";
const request=text=>({mode:"local",requestId:"local-review",revisionId:"r",text,tasks:["sentiment","paragraphs"]});
test("partial review retains source sentence positions, not automatic layer items",async()=>{
 const req=request("🌱。会议已经召开。未知文字。会议已经召开。");
 const response=await annotate(req,null,{mode:"local",useCache:false});
 assert.equal(response.status,"partialFailure");assert.equal(response.layers.sentiment.result,null);
 const review=await makeLocalSentimentReview(req,response,null);
 assert.deepEqual(review.rows.map(x=>x.label),[null,"NEUTRAL",null,"NEUTRAL"]);
 assert.equal(review.rows[1].start,2);assert.deepEqual(review.rows.filter(x=>x.itemText==="会议已经召开。").map(x=>x.occurrence),[0,1]);
 const receipt={...response,localSentimentReview:review};
 assert.equal(validateResponse(req,receipt).layers.sentiment.result,null);
 assert.equal(exactLocalSentimentReview(req,receipt),true);
 for(const mutate of [
  d=>d.rows[0].start++, d=>d.rows[1].occurrence++, d=>d.rows[1].label="OTHER",
  d=>d.rows[1].itemText="伪造", d=>d.rows.splice(1,1),d=>d.rows.reverse(),d=>d.revisionId="other",d=>d.textHash="bad"
 ]){
  const bad=structuredClone(receipt);mutate(bad.localSentimentReview);
  assert.throws(()=>validateResponse(req,bad),{code:"invalidReview"});
 }
 assert.equal(await makeLocalSentimentReview({...req,mode:"hybrid"},response,null),null);
});
test("review-only model assist cannot publish or override scope refusals",async t=>{
 for(const k of ["SEMANOTE_DUAL_NLP","SEMANOTE_UIE_HINTS"]){const old=process.env[k];process.env[k]="1";t.after(()=>old===undefined?delete process.env[k]:process.env[k]=old);}
 const req=request("会议已经召开。某某甲乙丙丁。味道太咸了。客户说服务很好。");
 const response=await annotate(req,null,{mode:"local",useCache:false});
 const calls=[];
 const review=await makeLocalSentimentReview(req,response,null,{analyze:async s=>{calls.push(s);return {opinion:["NEGATIVE",.99]};}});
 assert.deepEqual(calls,["味道太咸了。"]);
 assert.deepEqual(review.rows.map(x=>x.label),["NEUTRAL",null,"NEGATIVE",null]);
 assert.equal(response.layers.sentiment.status,"failed");assert.equal(response.layers.sentiment.result,null);
 const wrong=await makeLocalSentimentReview(req,response,null,{analyze:async()=>({opinion:["POSITIVE",.99]})});
 assert.equal(wrong.rows[2].label,null);
 const complete=request("会议已经召开。质量很好。");
 const success=await annotate(complete,null,{mode:"local",useCache:false});
 assert.equal(await makeLocalSentimentReview(complete,success,null),null);
 const quoted=request("他说“很满意。这个产品很好。”我觉得不错。");
 assert.equal(await makeLocalSentimentReview(quoted,await annotate(quoted,null,{mode:"local",useCache:false}),null),null);
});
test("switch-mode retry never treats advisory rows as completed or forwards them",async()=>{
 const req=request("会议已经召开。未知文字。");
 const old=await annotate(req,null,{mode:"local",useCache:false});
 const prior={...old,localSentimentReview:await makeLocalSentimentReview(req,old,null)};
 let calls=0;
 const cfg={id:"aliyun",model:"offline-synthetic",baseUrl:"https://example.invalid",apiKey:"none",timeoutSeconds:10};
 const retry=await annotate({...req,mode:"model"},cfg,{mode:"model",previousMode:"local",previousResponse:prior,useCache:false,providerCall:async(c,part,tasks)=>{
   calls++;assert.deepEqual(tasks,["sentiment"]);assert.equal(part,req.text);
   return {payload:{sentiment:[["会议已经召开。","NEUTRAL",0],["未知文字。","NEUTRAL",0]]},log:{}};
 }});
 assert.equal(calls,1);
 assert.equal(retry.layers.sentiment.status,"success");
 assert.equal(retry.localSentimentReview,undefined);
 assert.equal(retry.layers.paragraphs.result.resultId,prior.layers.paragraphs.result.resultId);
});
