import test,{after} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
const dir=await mkdtemp(resolve(tmpdir(),"smark-token-edges-"));
process.env.SEMANOTE_RUNTIME_ROOT=dir;
after(()=>rm(dir,{recursive:true,force:true}));
const{annotate}=await import("./agent.js");
const{cacheIdentity}=await import("./provider.js");
const{validateResponse,hash}=await import("./contract.js");
const cfg={id:"fixture",model:"edges",jsonMode:true,timeoutSeconds:10,apiKey:"offline",baseUrl:"https://example.invalid"};
const req=(text,mode="model",tasks=["pos","keywords","paragraphs"])=>({requestId:"edge-test",revisionId:"v1",text,mode,tasks});
async function run(request,payload,{useCache=false,mode=request.mode,previousResponse=null,previousMode}={}){
  const calls=[];
  const r=await annotate(request,cfg,{mode,useCache,previousResponse,previousMode,providerCall:async(_c,src,tasks,context)=>{
    calls.push({src,tasks,context}); return {payload:structuredClone(payload),log:{}};}});
  validateResponse(request,r);return {r,calls};
}
const tuple=(vals)=>vals.map(w=>[w,/^\p{P}$/u.test(w)?"PUNCT":"X"]);
const formats=rs=>[
  {tokens:rs}, {tokens:rs,segmentation:rs.map(r=>r[0]),pos:rs.map(r=>r[1])},
  {tokens:rs.map(([word,pos])=>({word,pos}))},
  {segmentation:rs.map(r=>r[0]),posLabels:rs.map(r=>r[1])},
  {tokens:rs.map(r=>r[0]),posLabels:rs.map(r=>r[1])}
];
test("first response: all pure model encodings reject any source-grapheme split; independent layers survive",async()=>{
  for(const pieces of [["e","\u0301"],["👩","🏽‍🔧"],["👩🏽","‍","🔧"],["☕","️"]])
    for(const form of formats(tuple(["标签",...pieces,"。"]))){
      const {r,calls}=await run(req("标签 "+pieces.join("")+"。"),{...form,keywords:["标签"]});
      assert.equal(calls.length,1);assert.equal(r.layers.segmentation.status,"failed");assert.equal(r.layers.pos.status,"failed");
      assert.equal(r.layers.keywords.status,"success");assert.equal(r.layers.paragraphs.status,"success");
    }
});
test("whole clusters, original codepoint spans, and equivalent NFC/NFD remain intact without invented tags",async()=>{
  for(const [source,echo] of [["e\u0301","e\u0301"],["e\u0301","é"],["é","e\u0301"],["👩🏽‍🔧","👩🏽‍🔧"],["☕️","☕️"],["🇸🇬","🇸🇬"]]){
    const {r}=await run(req("标签 "+source+"。"),{tokens:tuple(["标签",echo,"。"]),keywords:["标签"]});
    assert.equal(r.layers.pos.status,"success");
    const x=r.layers.segmentation.result.items[1],p=r.layers.pos.result.items[1];
    assert.equal(x.itemText,source);assert.deepEqual([x.spans[0].start,x.spans[0].end],[3,3+Array.from(source).length]);
    assert.equal(x.itemId,p.tokenItemId);assert.equal(p.label,"X");
  }
});
test("independently stale segmentation and a properly stamped stale POS cache cannot accept partial grapheme",async()=>{
  const text="标记 e\u0301 结束", request=req(text);
  const good={tokens:tuple(["标记","e\u0301","结束"]),keywords:["标记"]};
  await run(request,good,{useCache:true});
  const path=resolve(dir,"annotation-cache",cacheIdentity(cfg,text)+".model.json");
  const old=JSON.parse(await readFile(path,"utf8"));
  old.segmentation=["标记","e","\u0301","结束"].map(itemText=>({itemText}));
  old.pos=old.segmentation.map((_,tokenIndex)=>({tokenIndex,label:"X"}));
  old.posEvidenceRows=hash(JSON.stringify(["model-pos-rows-v1",old.segmentation,old.pos]));
  await writeFile(path,JSON.stringify(old));
  const fix=await run(request,good,{useCache:true});
  assert.equal(fix.calls.length,1);assert.deepEqual([...fix.calls[0].tasks].sort(),["pos","segmentation"]);
  assert.equal(fix.r.layers.pos.status,"success");assert.ok(fix.r.layers.segmentation.result.items.some(x=>x.itemText==="e\u0301"));
  const warm=await run(request,{}, {useCache:true});assert.equal(warm.calls.length,0);
});
test("fixed word POS retry must not attach tags to immutable partial clusters; no unnecessary remote request",async()=>{
  const text="标签 e\u0301。", old=req(text,"hybrid");
  const {r:prior}=await run(old,{segmentation:["标签","e","\u0301","。"],keywords:["标签"]});
  assert.equal(prior.layers.segmentation.status,"success");assert.equal(prior.layers.pos.status,"failed");
  const {r,calls}=await run(req(text),{posLabels:["X","X","X","PUNCT"]},{previousResponse:prior,previousMode:"hybrid"});
  assert.equal(calls.length,0);assert.equal(r.layers.pos.status,"failed");assert.equal(r.layers.pos.error.code,"retainedSegmentationMismatch");
  assert.deepEqual(r.layers.segmentation,prior.layers.segmentation);assert.deepEqual(r.layers.keywords,prior.layers.keywords);
});

test("archived authorized synthetic I3 receipt: literal source matches cannot place a boundary inside the first NFD letter",async()=>{
  const request=req("标签 é 旁边写着 café，标签 é 旁边写着 CAFÉ。\n图标 👩🏽‍🔧 表示维修。","model",["pos"]);
  const payload={"tokens":[["标签","NOUN"],["e","X"],["́","X"],["旁边","NOUN"],["写着","VERB"],["café","X"],["，","PUNCT"],["标签","NOUN"],["é","X"],["旁边","NOUN"],["写着","VERB"],["CAFÉ","X"],["。","PUNCT"],["图标","NOUN"],["👩🏽‍🔧","SYM"],["表示","VERB"],["维修","NOUN"],["。","PUNCT"]]};
  const split=await run(request,payload);
  assert.equal(split.calls.length,1);assert.equal(split.r.layers.segmentation.status,"failed");assert.equal(split.r.layers.pos.status,"failed");
  const revised=structuredClone(payload);
  revised.tokens.splice(1,2,["e\u0301","X"]); // supplied as a distinct mock response, never repaired in production
  const whole=await run(request,revised);assert.equal(whole.r.layers.pos.status,"success");
  const exact=whole.r.layers.pos.result.items;
  assert.deepEqual([exact[1].itemText,exact[1].spans[0].start,exact[1].spans[0].end],["e\u0301",3,5]);
  const person=exact.find(r=>r.itemText==="👩🏽‍🔧");assert.deepEqual([person.spans[0].start,person.spans[0].end,person.label],[35,39,"SYM"]);
});
