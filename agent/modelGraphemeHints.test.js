import test,{after} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";import{tmpdir}from"node:os";import{join}from"node:path";
const dir=await mkdtemp(join(tmpdir(),"smark-initial-egc-"));
process.env.SEMANOTE_RUNTIME_ROOT=dir;after(()=>rm(dir,{recursive:true,force:true}));
const {annotate}=await import("./agent.js"),{validateResponse}=await import("./contract.js");
const {buildRequest}=await import("./provider.js"),{firstSourceGraphemes}=await import("./modelGraphemeHints.js");
const seg=new Intl.Segmenter("zh",{granularity:"grapheme"}),cfg={id:"mock",jsonMode:true,model:"offline",baseUrl:"https://example.invalid",apiKey:"offline",timeoutSeconds:15,maxOutputTokens:8192};
const list=t=>firstSourceGraphemes(t,seg,()=>true);
const words=t=>[...seg.segment(t)].map(x=>x.segment).filter(x=>x.trim()).map(w=>[w,/^\p{P}$/u.test(w)?"PUNCT":"X"]);
async function run(text,{mode="model",tasks=["pos"],autoRepair=false,previousResponse=null,useCache=false,make=words}={}){
 const req={requestId:"r",revisionId:"v",text,mode,tasks},calls=[];
 const v=await annotate(req,cfg,{mode,autoRepair,previousResponse,useCache,providerCall:async(c,input,tasks,ctx)=>{
   calls.push({input,tasks:[...tasks],ctx,body:buildRequest(c,input,tasks,ctx)});
   return {payload:{tokens:make(input,calls.length),keywords:["甲"]},log:{}};
 }});
 validateResponse(req,v);return {v,calls};
}
test("bounded originals use half-open codepoint ranges; no copying controls or ungrounded chunks",()=>{
 const input="😀é👩🏽‍🔧🇯🇵ô";
 assert.deepEqual(list(input),[[1,3,"é"],[3,7,"👩🏽‍🔧"],[7,9,"🇯🇵"]]);
 assert.equal(firstSourceGraphemes(input,seg,()=>false),undefined);
 for(const t of ["ASCII\r\n中文"," \u0301","x"+"\u0301".repeat(8),"#\ufe0f\u20e3","\u0301\u0301"])assert.equal(list(t),undefined);
 const s="e"+"\u0301".repeat(7);assert.ok(Buffer.byteLength(JSON.stringify(list(s.repeat(8))))<=160);
});
test("only the initial pure token request gets source data; ignored advice still fails closed",async()=>{
 const text="甲é乙。",broken=t=>[["甲","X"],["e","X"],["́","X"],["乙","X"],["。","PUNCT"]];
 const r=await run(text,{autoRepair:true,make:broken});
 assert.equal(r.v.layers.pos.status,"failed");assert.equal(r.calls.length,2);
 const [a,b]=r.calls;assert.deepEqual(a.ctx.sourceGraphemes,[[1,3,"é"]]);assert.ok(!a.ctx.graphemeFeedback);
 assert.deepEqual(b.ctx.graphemeFeedback,{units:[{start:1,end:3,source:"é"}]});assert.ok(!b.ctx.sourceGraphemes);
 assert.equal(JSON.parse(a.body.messages[1].content).sourceGraphemes.length,1);
 assert.ok(!a.body.messages[0].content.includes("é"));
 const yes=await run(text,{make:()=>[["甲é","X"],["乙","X"],["。","PUNCT"]]});assert.equal(yes.v.layers.pos.status,"success");
 assert.equal(yes.v.layers.segmentation.result.items[0].itemText,"甲é");
});
test("normal Chinese/ASCII, nonpure and non-token requests keep the baseline body",async()=>{
 for(const [text,opts] of [["甲乙abc。",{}],["甲é乙。",{tasks:["keywords"]}],["甲é乙。",{mode:"hybrid"}],["甲é乙。",{mode:"local"}]]){
  const x=await run(text,opts);
  assert.equal(x.calls.length,opts.mode==="local"?0:1);
  for(const c of x.calls){assert.ok(!c.ctx.sourceGraphemes);assert.equal(c.body.messages[0].content.includes("sourceGraphemes"),false);}
 }
});
test("fixed segmentation on previous-job retry and healthy caches never trigger the initial hint",async()=>{
 const text="甲é乙。",first=await run(text,{make:t=>words(t).map(row=>[row[0],"NOT_A_TAG"])});
 assert.equal(first.v.layers.segmentation.status,"success");assert.equal(first.v.layers.pos.status,"failed");
 const fix=await run(text,{previousResponse:first.v});assert.equal(fix.calls.length,1);assert.deepEqual(fix.calls[0].tasks,["pos"]);
 assert.ok(!fix.calls[0].ctx.sourceGraphemes);assert.equal(fix.v.layers.pos.status,"success");
 const c=await run(text,{useCache:true});assert.equal(c.v.layers.pos.status,"success");assert.equal(c.calls.length,1);
 assert.equal((await run(text,{useCache:true})).calls.length,0);
});
test("chunk-local coordinates include only entire source graphemes; ordinary chunks stay unchanged",async()=>{
 const text="甲".repeat(360)+"x́"+"乙".repeat(370),r=await run(text);
 assert.ok(r.calls.length>1);assert.equal(r.v.layers.pos.status,"success");
 for(const c of r.calls){if(c.input.includes("x́")){
  const i=Array.from(c.input).indexOf("x");assert.deepEqual(c.ctx.sourceGraphemes,[[i,i+2,"x́"]]);
 }else assert.ok(!c.ctx.sourceGraphemes);}
});
