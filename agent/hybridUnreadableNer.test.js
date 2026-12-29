import test from "node:test";
import assert from "node:assert/strict";
import { annotate } from "./agent.js";
import { validateResponse } from "./contract.js";
import { readAnnotationCompletion, readProviderEnvelope } from "./providerCompletion.js";

const config={id:"synthetic",baseUrl:"https://example.org/v1",apiKey:"fixture",model:"fixture",timeoutSeconds:10,maxOutputTokens:2048};
const parse=(reason,content)=>readAnnotationCompletion({finish_reason:reason,message:{content}}, {});
const faults={
  incompleteCompletion:()=>parse("length",'{"ner":[]}'),
  invalidProviderResponse:()=>readProviderEnvelope(Buffer.from('{"choices":')),
  emptyCompletion:()=>parse("stop",""),
  invalidJson:()=>parse("stop","{"),
  providerRefusal:()=>parse("content_filter","")
};
const small="🎒李青交了800元。李青说谢谢。";
const local={engine:"hanlp-portable-1.8.6",rows:[[1,3,"PERSON"],[10,12,"PERSON"]]};
async function run(text,localNlp,providerCall,mode="hybrid",options={}){
  const request={requestId:"synthetic",revisionId:"v",text,tasks:["ner","paragraphs"],mode};
  const out=await annotate(request,config,{mode,useCache:false,localNlp,providerCall,...options});
  validateResponse(request,out); return out;
}
const rows=out=>out.layers.ner.result?.items.map(({itemText,label,spans})=>[itemText,label,spans[0].start,spans[0].end]);

test("hybrid recovers original local spans when all remote completions are unreadable",async()=>{
  const baseline=await run(small,local,()=>assert.fail("local-only never calls remote"),"local");
  const gold=[["李青","PERSON",1,3],["800元","MONEY",5,9],["李青","PERSON",10,12]];
  assert.deepEqual(rows(baseline),gold);
  for (const [code,call] of Object.entries(faults).filter(([code])=>code!=="providerRefusal")){
    const out=await run(small,local,call);
    assert.equal(out.status,"success",code);
    assert.deepEqual(rows(out),gold,code);
    assert.equal(out.execution.networkCalls,1);
    assert.equal(out.execution.repairCalls,0);
    assert.equal(out.execution.localFallbackReasons.ner,code);
    assert.equal(out.layers.ner.attempts.at(-1).provider,"local");
    const onlyModel=await run(small,local,call,"model");
    assert.equal(onlyModel.layers.ner.error.code,code);
  }
});

test("hybrid unreadable completion cannot override refusal, unanchored or reviewed evidence",async()=>{
  for (const [call,evidence,expected] of [
    [faults.providerRefusal,local,"providerRefusal"],
    [faults.invalidJson,null,"invalidJson"],
    [faults.invalidJson,{...local,rows:[]},"invalidJson"],
  ]){
    const failed=await run(small,evidence,call);
    assert.equal(failed.layers.ner.error.code,expected);
    assert.ok(!failed.execution.localFallbackLayers?.includes("ner"));
  }
  let calls=0;
  const repaired=await run(small,local,()=>{
    if (++calls===1) return {payload:{ner:[["李青","PERSON",0,0],["虚构","PERSON",0,0]]},log:{}};
    return faults.emptyCompletion();
  },"hybrid",{autoRepair:true});
  assert.equal(calls,2);
  assert.equal(repaired.layers.ner.status,"failed");
  assert.ok(!repaired.execution.localFallbackLayers?.includes("ner"));
});

test("one readable model chunk is not silently replaced by a local result after another chunk truncates",async()=>{
  const extended=small+"这批记录尚待整理。".repeat(36)+"最后校对。";
  const out=await run(extended,local,(_,fragment)=> fragment.includes("李青")
    ? {payload:{ner:[["李青","PERSON",0,0]]},log:{}}
    : faults.incompleteCompletion());
  assert.ok(out.execution.chunks>=2);
  assert.equal(out.layers.ner.status,"failed");
  assert.ok(out.entityReview.rows.some(r=>r.itemText==="李青"));
  assert.equal(out.layers.paragraphs.status,"success");
  assert.ok(!out.execution.localFallbackLayers?.includes("ner"));
});

test("mixed unreadable and transport failures require affirmative local evidence in either order; any refusal blocks recovery",async()=>{
  // Different outcomes per chunk. The 429 path cancels later requests, so
  // place it last to ensure that both failure categories really occurred.
  const text="🎒宋芙写信。" + "记录正在重新校对。".repeat(55) + "柳青回了信。";
  const last=Array.from(text.slice(0,text.indexOf("柳青"))).length;
  const proof={...local,rows:[[1,3,"PERSON"],[last,last+2,"PERSON"]]};
  for (const [kind,firstBad,ok] of [
    ["providerUnavailable",true,true],["providerUnavailable",false,true],
    ["providerRateLimited",true,true],["providerRefusal",true,false],["providerRefusal",false,false],
  ]) {
    const observed=new Set(); let calls=0;
    const out=await run(text,proof,(_,part)=>{
      const code=(part.includes("宋芙")===firstBad)?"invalidJson":kind;
      calls++; observed.add(code); throw Object.assign(new Error("fixture"),{code});
    },"hybrid",{concurrency:1});
    assert.deepEqual(observed,new Set(["invalidJson",kind]));
    assert.equal(out.execution.repairCalls,0);
    assert.equal(out.execution.networkCalls,calls);
    assert.equal(calls,kind==="providerRateLimited" ? 2 : out.execution.chunks);
    assert.ok(out.execution.chunks>=3);
    if (ok) {
      assert.deepEqual(rows(out),[[ "宋芙","PERSON",1,3 ],[ "柳青","PERSON",last,last+2 ]]);
      assert.ok(out.execution.localFallbackLayers.includes("ner"));
    } else {
      assert.equal(out.layers.ner.status,"failed");
      assert.ok(!out.execution.localFallbackLayers?.includes("ner"));
    }
  }
});
