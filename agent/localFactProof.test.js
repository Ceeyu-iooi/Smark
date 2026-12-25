import test from "node:test";
import assert from "node:assert/strict";
import {localQuantityFacts} from "./localFactProof.js";
import {localSentimentItems} from "./localSentiment.js";
import {enrichLocalOpinion} from "./localOpinion.js";
import {localSixItems} from "./localSixLayers.js";
const actual=(tokens)=>({engine:"hanlp-portable-1.8.6",stages:{tokens:"ready"},tokens,localOnly:true});
test("numeric propositions require exact token grounding and ready local stage",()=>{
 const text="该设备额定电压220伏。";
 const tokens=[["该","r"],["设备","n"],["额定","b"],["电压","n"],["220","m"],["伏","q"],["。","w"]];
 assert.equal(localQuantityFacts(text,actual(tokens)).get(text),"NEUTRAL");
 assert.equal(localSentimentItems(text,actual(tokens))[0].label,"NEUTRAL");
 for(const nlp of [{...actual(tokens),stages:{tokens:"unavailable"}},{...actual(tokens),engine:"unknown"},actual(tokens.slice(1)),actual(tokens.map(([w,t])=>[w,t==="m"?"a":t]))]){
   assert.equal(localQuantityFacts(text,nlp).size,0);
   assert.throws(()=>localSentimentItems(text,nlp));
 }
 assert.throws(()=>localSentimentItems(text,{...actual(tokens),localOnly:false}));
});
test("quantity modifiers are not silently normalized to neutral",()=>{
 const cases=[
  ["这间学校有六个破旧教室。",[["这","r"],["间","f"],["学校","n"],["有","v"],["六","m"],["个","q"],["破旧","a"],["教室","n"],["。","w"]],"NEGATIVE"],
  ["这台电脑有两个很方便的接口。",[["这","r"],["台","q"],["电脑","n"],["有","v"],["两","m"],["个","q"],["很","d"],["方便","a"],["的","uj"],["接口","n"],["。","w"]],"POSITIVE"],
  ["这个实验室仅有三台设备。",[["这个","r"],["实验室","n"],["仅","d"],["有","v"],["三","m"],["台","q"],["设备","n"],["。","w"]],"REVIEW"],
 ];
 for(const [text,tokens,want] of cases){
  const nlp=actual(tokens);
  assert.equal(localQuantityFacts(text,nlp).get(text),want);
  if(want==="REVIEW"){assert.throws(()=>localSentimentItems(text,nlp));assert.throws(()=>localSixItems("sentiment",text,nlp),{code:"localNoEvidence"});}else{
    const [item]=localSentimentItems(text,nlp);assert.equal(item.label,want);assert.equal(item.itemText,text);assert.deepEqual(item.spans.map(s=>[s.start,s.end]),[[0,Array.from(text).length]]);
  }
 }
});
test("fact evidence is shared by the planner, only pure local",async t=>{
 for(const k of ["SEMANOTE_DUAL_NLP","SEMANOTE_UIE_HINTS"]){const old=process.env[k];process.env[k]="1";t.after(()=>old===undefined?delete process.env[k]:process.env[k]=old);}
 const text="本书共六章。味道太咸了。";
 const nlp=actual([["本书","r"],["共","d"],["六","m"],["章","q"],["。","w"],["味道","n"],["太","d"],["咸","a"],["了","ul"],["。","w"]]);
 let calls=[];
 const evidence=await enrichLocalOpinion({mode:"local",text,tasks:["sentiment"]},nlp,null,async s=>{calls.push(s);return {opinion:["NEGATIVE",.99]};});
 assert.deepEqual(calls,["味道太咸了。"]);
 assert.deepEqual(localSentimentItems(text,evidence).map(x=>x.label),["NEUTRAL","NEGATIVE"]);
 for(const mode of ["model","hybrid"])assert.equal(await enrichLocalOpinion({mode,text,tasks:["sentiment"]},nlp,null,()=>assert.fail()),nlp);
});
test("aspect proof consumes a nominal subject, complete predicate and source-aligned tokens",()=>{
 const cases=[
  ["投影仪的画质清晰。",[["投影仪","n"],["的","uj"],["画质","n"],["清晰","a"],["。","w"]],"POSITIVE"],
  ["航站楼服务态度差。",[["航站楼","n"],["服务","vn"],["态度","n"],["差","a"],["。","w"]],"NEGATIVE"],
  ["咖啡机性价比不差。",[["咖啡","n"],["机","ng"],["性","ng"],["价","n"],["比","p"],["不","d"],["差","a"],["。","w"]],"POSITIVE"],
  ["整机外观漂亮，配置均衡。",[["整机","n"],["外观","n"],["漂亮","a"],["，","w"],["配置","vn"],["均衡","a"],["。","w"]],"POSITIVE"],
  ["在线订单处理效率低。",[["在线","vn"],["订单","n"],["处理","v"],["效率","n"],["低","a"],["。","w"]],"NEGATIVE"],
 ];
 for(const [text,tokens,want] of cases){
   const e=actual(tokens);
   assert.equal(localQuantityFacts(text,e).get(text),want,text);
   const [item]=localSentimentItems(text,e);
   assert.equal(item.label,want);
   assert.deepEqual(item.spans.map(s=>[s.start,s.end]),[[0,Array.from(text).length]]);
   assert.equal(localQuantityFacts(text,actual(tokens.slice(1))).size,0);
   assert.equal(localQuantityFacts(text,{...e,stages:{tokens:"unavailable"}}).size,0);
 }
});
test("aspect proof never guesses physical size, scope, fragments, mixed polarity or unattributed claims",()=>{
 const cases=[
  ["设备声音大。",[["设备","n"],["声音","n"],["大","a"],["。","w"]]],
  ["外观漂亮，噪音太大。",[["外观","n"],["漂亮","a"],["，","w"],["噪音","n"],["太","d"],["大","a"],["。","w"]]],
  ["公司宣称产品性能强劲。",[["公司","n"],["宣","nr"],["称","v"],["产品","n"],["性能","n"],["强劲","a"],["。","w"]]],
  ["外观漂亮的样品",[["外观","n"],["漂亮","a"],["的","uj"],["样品","n"]]],
  ["环境优劣尚不清楚。",[["环境","n"],["优劣","n"],["尚","d"],["不","d"],["清楚","a"],["。","w"]]],
  ["配置不太差。",[["配置","vn"],["不","d"],["太","d"],["差","a"],["。","w"]]],
 ];
 for(const [text,tokens] of cases)assert.equal(localQuantityFacts(text,actual(tokens)).size,0,text);
});
test("operating-condition measurement cannot donate neutrality to a distinct evaluated predicate",()=>{
 const examples=[
 ["CPU占用达到90%时内存依然很充裕。",[["CPU","nx"],["占用","v"],["达到","v"],["90","m"],["%","nx"],["时","ng"],["内存","n"],["依然","d"],["很","d"],["充裕","a"],["。","w"]],"POSITIVE"],
 ["CPU达到90%时内存很紧张。",[["CPU","nx"],["达到","v"],["90","m"],["%","nx"],["时","ng"],["内存","n"],["很","d"],["紧张","a"],["。","w"]],"NEGATIVE"],
 ["负载达到100%时噪声太大。",[["负载","vn"],["达到","v"],["100","m"],["%","nx"],["时","ng"],["噪声","n"],["太","d"],["大","a"],["。","w"]],"NEGATIVE"]
 ];
 for(const [text,tokens,label] of examples){
  const e=actual(tokens);
  assert.equal(localQuantityFacts(text,e).get(text),label);
  assert.equal(localSentimentItems(text,e)[0].label,label);
  assert.equal(localSentimentItems(text,{...e,localOnly:false})[0].label,"NEUTRAL");
  assert.equal(localQuantityFacts(text,actual(tokens.slice(1))).size,0);
 }
 const full=examples[1][1];
 assert.equal(localQuantityFacts("报告称"+examples[1][0],actual([["报告","n"],["称","v"],...full])).size,0);
 assert.equal(localQuantityFacts("假如"+examples[1][0],actual([["假如","c"],...full])).size,0);
 const fragment=examples[0][1].slice(0,-1).concat([["的","uj"],["描述","v"]]);
 assert.equal(localQuantityFacts(examples[0][0].slice(0,-1)+"的描述",actual(fragment)).size,0);
});
