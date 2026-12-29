import test from "node:test";
import assert from "node:assert/strict";
import { annotate } from "./agent.js";
import { validateResponse } from "./contract.js";

const start="🌿黄栎上午寄来材料。清点名单要先核对编号。";
const body="归还的清单按用途分开打印，审核先看条码末三位，再到外箱检查锁扣。";
const mid="后补的一份检修说明会装在最里面，拆掉泡棉才可看见，仓库不提供拆装的工具。";
const text=start+body+mid+body+"\r\n黄栎交来一摞纸样，俞虹把登记表补齐。";
const config={id:"fixture",baseUrl:"https://example.invalid/v1",apiKey:"fixture",model:"fixture",timeoutSeconds:10,maxOutputTokens:2048};
const request={requestId:"block-review",revisionId:"v",text,tasks:["ner","paragraphs"],mode:"hybrid"};
const end=Array.from(text.slice(0,text.lastIndexOf("黄栎"))).length;
const localNlp={engine:"hanlp-portable-1.8.6",rows:[[1,3,"PERSON"],[end,end+2,"PERSON"]]};
function fault(code) { throw Object.assign(new Error("fixture"),{code}); }
async function run(providerCall, options={},req=request){
  const out=await annotate(req,config,{mode:req.mode,useCache:false,concurrency:1,localNlp,providerCall,...options});
  validateResponse(req,out);
  return out;
}
const reply=ner=>({payload:{ner},log:{}});
const hole=(_,part)=>part.includes("俞虹")?fault("invalidJson"):reply([]);

test("anchoring Huang in the broken chunk does not prove completeness or fill a readable empty chunk",async()=>{
  const out=await run(hole);
  assert.equal(out.status,"partialFailure");
  assert.equal(out.layers.ner.status,"failed");
  assert.equal(out.layers.ner.result,null);
  assert.equal(out.layers.paragraphs.status,"success");
  assert.deepEqual(out.failedBlockEntityReview,{source:"local-unreadable-block",
    rows:[{itemText:"黄栎",label:"PERSON",occurrence:1,start:end,end:end+2}]});
  assert.equal(out.entityReview,undefined);
  assert.equal(out.execution.localFallbackLayers,undefined);
  assert.equal(out.execution.networkCalls,out.execution.chunks);
  assert.equal(out.execution.repairCalls,0);
  const forged=structuredClone(out); forged.failedBlockEntityReview.rows[0].start=1;
  assert.throws(()=>validateResponse(request,forged),{code:"invalidReview"});
});

test("valid model draft and independently anchored local draft remain separate",async()=>{
  const out=await run((_,part,tasks,ctx)=>{
    if (part.includes("俞虹"))return fault("emptyCompletion");
    if (part.startsWith("🌿"))return reply([["黄栎","PERSON",ctx.sentences.findIndex(s=>s.includes("黄栎")),0]]);
    return reply([]);
  });
  assert.equal(out.layers.ner.status,"failed");
  assert.deepEqual(out.entityReview.rows.map(x=>x.occurrence),[0]);
  assert.deepEqual(out.failedBlockEntityReview.rows.map(x=>x.occurrence),[1]);
});

test("unanchored local, readable-invalid, refused and model-only chunks never produce new local block suggestions",async()=>{
  const samples=[
    await run(hole,{localNlp:{...localNlp,rows:[[1,3,"PERSON"]]}}),
    await run((_,part)=>part.includes("俞虹")?reply([["不存在","PERSON",0,0]]):reply([])),
    await run((_,part)=>part.includes("俞虹")?fault("invalidJson"):part.includes("检修说明")?fault("providerRefusal"):reply([])),
    await run(hole,{}, {...request,mode:"model"}),
  ];
  for(const r of samples){
    assert.equal(r.layers.ner.status,"failed");
    assert.equal(r.failedBlockEntityReview,undefined);
  }
});

test("a prior local block candidate does not silently carry to successful or refusing retries",async()=>{
  const prior=await run(hole);
  const refuse=await run(()=>fault("providerRefusal"),{previousResponse:prior});
  assert.equal(refuse.failedBlockEntityReview,undefined);
  assert.deepEqual(refuse.layers.paragraphs,prior.layers.paragraphs);
  const clean=await run((_,part,tasks,{sentences})=>{
    const i=sentences.findIndex(s=>s.includes("俞虹"));
    return reply(i<0?[]:[["俞虹","PERSON",i,0]]);
  },{previousResponse:prior});
  assert.equal(clean.layers.ner.status,"success");
  assert.equal(clean.failedBlockEntityReview,undefined);
  assert.deepEqual(clean.layers.paragraphs,prior.layers.paragraphs);
});


test("receipt contract rejects duplicate, disguised duplicate, or reordered rows",async()=>{
  const yu=Array.from(text.slice(0,text.indexOf("俞虹"))).length;
  const out=await run(hole,{localNlp:{...localNlp,rows:[...localNlp.rows,[yu,yu+2,"PERSON"]]}});
  assert.deepEqual(out.failedBlockEntityReview.rows.map(r=>r.itemText),["黄栎","俞虹"]);
  const duplicate=structuredClone(out);
  duplicate.failedBlockEntityReview.rows.push(duplicate.failedBlockEntityReview.rows[0]);
  assert.throws(()=>validateResponse(request,duplicate),{code:"duplicateItem"});
  const disguise=structuredClone(duplicate);
  disguise.failedBlockEntityReview.rows[2].subject="ignored extra key";
  assert.throws(()=>validateResponse(request,disguise),{code:"invalidReview"});
  const reordered=structuredClone(out);
  reordered.failedBlockEntityReview.rows.reverse();
  assert.throws(()=>validateResponse(request,reordered),{code:"invalidReview"});
});

test("hybrid broken-block review validates at origin, not at local/model destination",async()=>{
  const prior=await run(hole), original=structuredClone(prior);
  for(const mode of ["local","model"]){
    const dest={...request,mode}; const batches=[];
    const out=await run((_,part,tasks,{sentences})=>{
      batches.push([...tasks]);const i=sentences.findIndex(s=>s.includes("俞虹"));
      return reply(i<0?[]:[["俞虹","PERSON",i,0]]);
    },{previousResponse:prior,previousMode:"hybrid"},dest);
    assert.deepEqual(out.layers.paragraphs,original.layers.paragraphs);
    assert.equal(out.failedBlockEntityReview,undefined);
    assert.equal(out.layers.ner.status,"success");
    if(mode==="model"){assert.ok(batches.length>0);assert.ok(batches.every(b=>b.length===1 && b[0]==="ner"));}
    else assert.deepEqual(batches,[]);
    assert.deepEqual(prior,original);
  }
  let calls=0;
  const bad=structuredClone(prior);
  bad.failedBlockEntityReview.rows[0].start++;
  await assert.rejects(run(()=>{calls++;return reply([])},{previousResponse:bad,previousMode:"hybrid"},{...request,mode:"model"}),{code:"invalidReview"});
  assert.equal(calls,0);
});
