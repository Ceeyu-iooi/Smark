import test from "node:test";
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
import {hybridNerReferenceRepairVersion, promptVersion} from "./prompts.js";
import assert from "node:assert/strict";
import {annotate} from "./agent.js";
import {buildRequest} from "./provider.js";
import {validateResponse} from "./contract.js";
import {judgmentReconciler} from "./judgmentEvidence.js";
import {positions} from "./contract.js";
import {repairHybridEntityOrdinals} from "./hybrid.js";
import {hybridFallbackSummary} from "../frontend/src/annotationPresentation.js";

const view=layer=>layer.result?.items.map(({itemText,label,spans})=>({itemText,label,spans}));
const config={id:"fixture",model:"test",baseUrl:"https://example.invalid/v1",apiKey:"offline",timeoutSeconds:10};
async function run({text,rows,initial,repair,mode="hybrid",autoRepair=true,ready=true,previousResponse=null}) {
  const req={text,mode,tasks:["ner","paragraphs"],requestId:"one",revisionId:"revision",autoRepair},calls=[];
  const result=await annotate(req,config,{mode,autoRepair,retryAutoRepair:autoRepair,previousResponse,
    useCache:false,localNlp:{engine:"hanlp-portable-1.8.6",rows,stages:{rows:ready?"ready":"unavailable"}},
    providerCall:async(cfg,input,tasks,ctx)=>{
      calls.push({tasks:[...tasks],msg:JSON.parse(buildRequest(cfg,input,tasks,ctx).messages[1].content)});
      const answer=calls.length===1?initial:repair??initial;
      return {payload:{ner:typeof answer==="function"?answer(calls.at(-1).msg):structuredClone(answer)},log:{}};
    }});
  validateResponse(req,result);return {result,calls};
}
test("explicit hybrid, matching independent source, astral prefix: recover a stray one-based ordinal without another model call",async()=>{
  const r=await run({text:"🌱周航到场。",rows:[[1,3,"PERSON"]],initial:[[0,"PERSON",0,1]]});
  assert.equal(r.calls.length,1);assert.equal(r.result.status,"success");
  assert.equal(r.result.execution.anchoredNerOrdinalRepairs,1);
  assert.deepEqual(r.result.layers.ner.result.items.map(x=>[x.itemText,x.spans[0].start,x.spans[0].end]),[["周航",1,3]]);
});
test("document-relative ordinal of repeated name only repairs when sentence and concrete independent offsets both agree",async()=>{
  const r=await run({text:"周航出席。周航离开。",rows:[[0,2,"PERSON"],[5,7,"PERSON"]],initial:[[1,"PERSON",1,1]],autoRepair:false});
  assert.equal(r.result.status,"success");assert.equal(r.calls.length,1);
  assert.equal(r.result.execution.anchoredNerOrdinalRepairs,1);
  assert.deepEqual(r.result.layers.ner.result.items.map(x=>x.spans[0].start),[5]);
});
test("real same-sentence ambiguity is not normalized; one authorized NER-only repair preserves the sibling",async()=>{
  const args={text:"周航看见周航。",rows:[[0,2,"PERSON"],[4,6,"PERSON"]],initial:[[0,"PERSON",0,1]],repair:[["周航","PERSON",0,1]]};
  const r=await run(args);
  assert.equal(r.calls.length,2);assert.equal(r.result.status,"success");
  assert.equal(r.result.execution.anchoredNerOrdinalRepairs,undefined);
  assert.equal(r.calls[0].msg.nerReferenceRepair,undefined);
  assert.ok(r.calls[0].msg.mentions);assert.equal(r.calls[1].msg.mentions,undefined);
  assert.match(r.calls[1].msg.nerReferenceRepair,/完整 ner 清单/);assert.deepEqual(r.calls[1].tasks,["ner"]);
  assert.equal(r.result.layers.paragraphs.status,"success");
  assert.deepEqual(r.result.layers.ner.result.items.map(x=>x.spans[0].start),[4]);
  const local=await run({...args,mode:"local"});
  for(const [repair,reason] of [[args.initial,"invalidEntityReference"],[[],"emptyLayer"],[[["周航","PERSON",0,9]],"invalidOccurrence"]]){
    const bad=await run({...args,repair});
    assert.equal(bad.calls.length,2);assert.equal(bad.result.status,"success");
    const layer=bad.result.layers.ner;
    assert.equal(layer.error,null);
    assert.deepEqual(view(layer),view(local.result.layers.ner));
    assert.deepEqual(layer.attempts.map(a=>[a.provider,a.status,a.error?.code]),[
      ["fixture","failed","conflictingEntityReference"],["fixture","failed",reason],["local","success",undefined]]);
    const d=bad.result.execution.remoteNerReferenceRecovery;
    assert.equal(d.needsReview,true);assert.equal(d.acceptedRemoteRows,0);
    assert.equal(d.repairReason,reason);assert.equal(d.localResultId,layer.result.resultId);
    assert.match(hybridFallbackSummary({request:{mode:"hybrid"},state:"success",response:bad.result}),/回退独立本地候选，仍需复核/);
  }
  const no=await run({...args,autoRepair:false});assert.equal(no.calls.length,1);
  assert.equal(no.result.layers.ner.error.code,"conflictingEntityReference");
});
test("no implicit correction of an arbitrary offset, mismatched class or incorrect chunk; no repair text on pure-model/local/healthy",async()=>{
  const c={text:"周航来了。",starts:[0]},s=[{itemText:c.text,occurrence:0}],h=[{row:["周航","PERSON",0,0],occurrence:0}],j=[[0,2,"PERSON"]];
  for(const args of [[[[0,"PERSON",0,9]],c,s,h,j],[[[0,"TIME",0,1]],c,s,h,j],
    [[[0,"PERSON",1,1]],c,s,h,j],[[[0,"PERSON",0,1]],{...c,starts:[0,8]},s,h,j],
    [[[0,"PERSON",0,1]],c,s,h,[]]]){
    assert.equal(repairHybridEntityOrdinals(...args),null);
  }
  for(const mode of ["hybrid","model","local"]){
    const r=await run({text:c.text,rows:j,initial:[["周航","PERSON",0,0]],mode});
    assert.ok(r.calls.every(x=>!Object.hasOwn(x.msg,"nerReferenceRepair")));
    assert.equal(r.result.execution.anchoredNerOrdinalRepairs,undefined);
    if(mode==="local")assert.equal(r.calls.length,0);
  }
});

test("synthetic court judgment: distinct numbered parties, repeated ordinal, same downstream judicial reconciliation as a correctly grounded reference",async()=>{
  const text="甲市人民法院民事判决书。原告周某1出庭。被告周某2提交答辩。经审理查明，周某1提交收据。本院判决如下：驳回原告诉讼请求。";
  assert.equal(typeof judgmentReconciler(text,"hybrid"),"function");
  const rows=["周某1","周某2"].flatMap(word=>positions(text,word).map(at=>[at,at+3,"PERSON"]));
  function answer(msg,bad) {
    const entries=Object.entries(msg.mentions).filter(([,v])=>["周某1","周某2"].includes(v[0]));
    assert.equal(entries.length,3);
    const target=entries.filter(([,v])=>v[0]==="周某1").at(-1);
    return entries.map(([id,v])=>bad && id===target[0]?[Number(id),"PERSON",v[2],1]:Number(id));
  }
  const good=await run({text,rows,initial:m=>answer(m,false),autoRepair:false});
  const fixed=await run({text,rows,initial:m=>answer(m,true),autoRepair:false});
  assert.equal(fixed.result.execution.anchoredNerOrdinalRepairs,1);
  assert.equal(fixed.calls.length,1);assert.equal(fixed.result.status,"success");
  const view=r=>r.layers.ner.result.items.map(({itemText,label,spans})=>({itemText,label,spans}));
  assert.deepEqual(view(fixed.result),view(good.result));
  for(const w of ["周某1","周某2"]) assert.deepEqual(view(fixed.result).filter(x=>x.itemText===w)
    .flatMap(x=>x.spans.map(y=>y.start)),positions(text,w));
});

test("bridge: repaired NER is not cached as a first-pass reply; scoped prompt version only on the explicit targeted retry",()=>{
  const dir=mkdtempSync(join(tmpdir(),"smark-hybrid-ner-wire-")), runtime=join(dir,"profile"), preload=join(dir,"fixture.mjs");
  try {
    writeFileSync(preload,`
import dns from 'node:dns/promises';
import {syncBuiltinESMExports} from 'node:module';
dns.lookup=async host=>{ if(host!=='fixture.invalid') throw Error('unexpected fixture host'); return [{address:'93.184.216.34',family:4}] };
syncBuiltinESMExports();
globalThis.fetch=async (url,opt)=>{
 if(url!=='https://fixture.invalid/v1/chat/completions')throw Error('fixture url refused');
 const p=JSON.parse(JSON.parse(opt.body).messages[1].content);
 const correct=p.text.includes('普通') || p.nerReferenceRepair && !p.mentions;
 const ner=correct?[['周航','PERSON',0,p.text.includes('看见')?1:0]]:[[0,'PERSON',0,1]];
 return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({ner})}}]}),{headers:{'content-type':'application/json'}});
};`);
    const invoke=(text,rows,requestId)=>{
      const request={requestId,revisionId:"revision",text,tasks:["ner","paragraphs"],mode:"hybrid",autoRepair:true};
      const body={action:"annotate",request,remoteConsent:true,autoRepair:true,
        providerConfig:{...config,baseUrl:"https://fixture.invalid/v1"},localNlp:{engine:"hanlp-portable-1.8.6",stages:{rows:"ready"},rows}};
      const v=spawnSync(process.execPath,["--import",pathToFileURL(preload).href,"agent/bridge.mjs"],{encoding:"utf8",timeout:15000,
        env:{...process.env,SMARK_RUNTIME_ROOT:runtime,SMARK_UIE_HINTS:"0"},input:JSON.stringify(body)});
      assert.equal(v.status,0,v.stdout+v.stderr);const out=JSON.parse(v.stdout);
      validateResponse(request,out);assert.equal(out.status,"success");return out.execution.networkCalls;
    };
    for(const [input,rows,calls] of [
      ["周航看见周航。",[[0,2,"PERSON"],[4,6,"PERSON"]],[2,2]],
      ["🌱周航到场。",[[1,3,"PERSON"]],[1,1]],
      ["周航普通到场。",[[0,2,"PERSON"]],[1,0]]
    ]) assert.deepEqual([invoke(input,rows,"one"),invoke(input,rows,"two")],calls);
    const logs=readdirSync(join(runtime,"model-logs")).map(f=>JSON.parse(readFileSync(join(runtime,"model-logs",f),"utf8")))
      .filter(x=>x.state==="success" && x.repairPromptVersion);
    assert.equal(logs.length,2);assert.ok(logs.every(x=>x.repairPromptVersion===hybridNerReferenceRepairVersion && x.promptVersion===promptVersion));
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test("judgment conflict with remote-only fragment: use exact whole independent local layer, leave no remote fragment or conflicting evidence in it", async()=>{
  const text="甲市人民法院民事判决书。原告周某1出庭。被告周某2提交答辩。经审理查明，周某1提交收据，记录甲行。判决如下：驳回原告诉讼请求。";
  const rows=["周某1","周某2"].flatMap(word=>positions(text,word).map(at=>[at,at+3,"PERSON"]));
  assert.equal(typeof judgmentReconciler(text,"hybrid"),"function");
  const initial=m=>{
    const entries=Object.entries(m.mentions), person=entries.find(([,v])=>v[0]==="周某1");
    const bad=[Number(person[0]),"PERSON",person[1][2]+1,0];
    return [bad,["甲行","ORGANIZATION",Object.entries(m.sentences).find(([,v])=>v.includes("甲行"))[0]*1,0]];
  };
  const fixed=await run({text,rows,initial,repair:[]});
  const local=await run({text,rows,mode:"local"});
  const layer=fixed.result.layers.ner;
  assert.equal(fixed.result.status,"success");
  assert.equal(fixed.result.execution.remoteNerReferenceRecovery.excludedRemoteCandidates,1);
  assert.deepEqual(view(layer),view(local.result.layers.ner));
  assert.ok(!view(layer).some(x=>x.itemText==="甲行"));
  const req={requestId:"one",revisionId:"revision",text,tasks:["ner","paragraphs"],mode:"hybrid",autoRepair:true};
  for(const mutate of [
    r=>r.execution.remoteNerReferenceRecovery.needsReview=false,
    r=>r.execution.remoteNerReferenceRecovery.acceptedRemoteRows=1,
    r=>r.execution.remoteNerReferenceRecovery.localResultId="forged",
    r=>r.execution.remoteNerReferenceRecovery.initialConflicts=2,
    r=>r.layers.ner.attempts.at(-1).provider="fixture",
    r=>r.layers.ner.attempts.at(-2).error.code="providerRefusal",
    r=>delete r.execution.remoteNerReferenceRecovery,
    r=>delete r.execution.localFallbackReasons.ner,
    r=>r.layers.ner.result.revisionId="other-revision",
  ]){
    const corrupt=structuredClone(fixed.result);mutate(corrupt);assert.throws(()=>validateResponse(req,corrupt));
  }
});
test("no provenance when disabled, local unavailable, unauthorized repair, refused or no eligible reference error",async()=>{
  const text="周航看见周航。", rows=[[0,2,"PERSON"],[4,6,"PERSON"]], initial=[[0,"PERSON",0,1]];
  for(const opts of [
    {ready:false},{rows:[]},{autoRepair:false},{mode:"model"},{repair:()=>{throw Object.assign(Error(),{code:"providerRefusal"})}},
    {repair:[["周航","UNKNOWN",0,0]]},
  ]){
    const r=await run({text,rows,initial,repair:[],...opts});
    if(!("ready" in opts) && !("rows" in opts) && opts.mode!=="model")
      assert.equal(r.result.layers.ner.status,"failed",JSON.stringify(opts));
    assert.equal(r.result.execution.remoteNerReferenceRecovery,undefined);
  }
  const prev=process.env.SMARK_HYBRID_NER_RECOVERY;
  try{process.env.SMARK_HYBRID_NER_RECOVERY="0";
    const disabled=await run({text,rows,initial,repair:[]});assert.equal(disabled.result.layers.ner.status,"failed");
  }finally{if(prev===undefined)delete process.env.SMARK_HYBRID_NER_RECOVERY;else process.env.SMARK_HYBRID_NER_RECOVERY=prev;}
});

test("one failed block cannot borrow a Java anchor from another block; a real whole-local fallback never imports a healthy remote-only block",async()=>{
  const text="周航看见周航。"+("普通段落描述。".repeat(100))+"韩冬当天看书。";
  const request={requestId:"chunk",revisionId:"rev",text,mode:"hybrid",tasks:["ner","paragraphs"],autoRepair:true};
  const han=positions(text,"韩冬")[0];
  const rows=[[0,2,"PERSON"],[4,6,"PERSON"],[han,han+2,"PERSON"]];
  async function trial(withLocalAnchor){
    let repaired=0;
    const options={mode:"hybrid",autoRepair:true,useCache:false,concurrency:1,
      localNlp:{engine:"hanlp-portable-1.8.6",stages:{rows:"ready"},
        rows:withLocalAnchor?rows:[rows[2]],uie:{state:"ready",rows:withLocalAnchor?[]:[rows[0],rows[1]]}},
      providerCall:async(c,input,tasks,ctx)=>{
        if(ctx.nerReferenceRepair){repaired++;return {payload:{ner:[]},log:{}};}
        let ner=[];
        if(input.includes("周航看见周航")) ner=[[0,"PERSON",0,1]];
        else if(input.includes("韩冬")) ner=[["韩冬","ORGANIZATION",0]]; // valid span, wrong class, must not cross into fallback.
        return {payload:{ner},log:{}};
      }};
    const v=await annotate(request,config,options);validateResponse(request,v);
    assert.equal(repaired,1);assert.ok(v.execution.chunks>=2);return v;
  }
  const good=await trial(true);
  assert.equal(good.layers.ner.status,"success");
  assert.equal(good.execution.remoteNerReferenceRecovery.excludedRemoteCandidates,1);
  assert.equal(view(good.layers.ner).find(x=>x.itemText==="韩冬").label,"PERSON");
  const blocked=await trial(false);
  assert.equal(blocked.layers.ner.status,"failed");
  assert.equal(blocked.execution.remoteNerReferenceRecovery,undefined);
});
