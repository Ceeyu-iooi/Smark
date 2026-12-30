import {test} from 'node:test';
import assert from 'node:assert/strict';
import {annotate} from './agent.js';
import {validateResponse} from './contract.js';
import {indexedSentenceReview,modelSentenceReview} from './partialSpeechReview.js';

const text="🌊灯已亮。窗已关。🌊灯已亮。";
const request={text,mode:"model",requestId:"sentence-review",revisionId:"r",tasks:["intent","sentiment","keywords"]};
const cfg={id:"fixture",model:"test",timeoutSeconds:10,baseUrl:"https://example.org/v1",apiKey:"fixture"};
const data=()=>({keywords:["窗"],intent:[[0,"INFORM",0],[1,"REQUEST",0],[2,"OTHER",0]],
  sentiment:[[0,"NEUTRAL",0],[1,"POSITIVE",0],[2,"NEGATIVE",0]]});
async function run(answers,autoRepair=false){
  let count=0;
  const r=await annotate(request,cfg,{mode:"model",autoRepair,useCache:false,modelReview:true,providerCall:async()=>{
    const payload=answers[count++];if(payload instanceof Error)throw payload;return {payload,log:{}};
  }});
  validateResponse(request,r);assert.equal(count,answers.length);return r;
}
test("failed ordinal keeps separately bound positions for review, with no implied success or draft",async()=>{
  const r=await run([data()]);assert.equal(r.status,"partialFailure");
  assert.equal(r.partialSpeechReview,undefined);assert.equal(r.editableDraft,undefined);
  for(const t of ["intent","sentiment"]){
    const part=r.modelSentenceReview.tasks[t];
    assert.equal(r.layers[t].status,"failed");assert.equal(r.layers[t].result,null);
    assert.equal(part.source,"model");assert.deepEqual(part.missing,[{start:9,end:14}]);
    assert.deepEqual(part.items.map(x=>[x.label,x.spans[0].start,x.spans[0].end]),
      [[data()[t][0][1],0,5],[data()[t][1][1],5,9]]);
  }
  for(const change of [v=>v.revisionId="x",v=>v.textHash="x",v=>v.tasks.intent.items[0].spans[0].start=1,
    v=>v.tasks.intent.source="local",v=>v.tasks.intent.missing=[],v=>v.tasks.intent.items[0].label="NOT_A_LABEL",
    v=>v.tasks.intent.items[0].spans[0].surfaceText="x",v=>v.tasks.intent.items.reverse(),v=>v.tasks.intent.items[1].itemId=v.tasks.intent.items[0].itemId]){
    const altered=structuredClone(r);change(altered.modelSentenceReview);
    assert.throws(()=>validateResponse(request,altered),{code:"invalidReview"});
  }
});
test("duplicate IDs, shifted indexes, partial shape and competing fields cannot supply indexed review",()=>{
  for(const edit of [v=>v.intent.pop(),v=>v.intent.reverse(),v=>v.intent[0][0]="0",v=>v.intent[0][0]=1,
    v=>v.intent[1].push(5),v=>v.intent[1][1]="UNKNOWN",v=>v.intent[0][2]=-1,v=>v.intent[2][2]="1",
    v=>v.evidence=[],v=>v.intentLabels=["INFORM","REQUEST","OTHER"],v=>v.intent_labels=null]){
    const p=data();edit(p);assert.deepEqual(indexedSentenceReview("intent",p,text),[]);
  }
});
test("a replaced reply never leaks into a later refusal, conflict or successful repair",async()=>{
  for(const next of [Object.assign(new Error(),{code:"timeout"}),{}, {intentLabels:["OTHER"],sentimentLabels:["NEGATIVE"]}]){
    const r=await run([data(),next],true);assert.equal(r.modelSentenceReview,undefined);
    assert.equal(r.layers.intent.status,"failed");
  }
  const fixed=data();fixed.intent[2][2]=1;fixed.sentiment[2][2]=1;
  const r=await run([data(),fixed],true);assert.equal(r.status,"success");assert.equal(r.modelSentenceReview,undefined);
});
test("even a correctly labeled fragment across a chunk edge is excluded",()=>{
  const item=indexedSentenceReview("intent",data(),text)[0];
  const block={starts:[1],valid:{intent:[item]},failures:{}};
  assert.equal(modelSentenceReview({...request,text:"甲"+text},{intent:{status:"failed"}},[block]),undefined);
});
test("direct clients without origin support retain legacy retry behavior; web callers must supply the saved mode",async()=>{
  const q={...request,tasks:[...request.tasks,"events"]};
  const get=async modelReview=>{
    const payload={...data(),events:[[1,"已关",JSON.stringify({subject:["窗"],object:["关"]})]]};
    return annotate(q,cfg,{mode:"model",useCache:false,...(modelReview&&{modelReview:true}),
      providerCall:async()=>({payload,log:{}})});
  };
  const prior=await get(false),web=await get(true);
  assert.equal(prior.modelSentenceReview,undefined);assert.equal(prior.roleOccurrenceReview,undefined);
  assert(web.modelSentenceReview&&web.roleOccurrenceReview);
  for(const mode of ["local","hybrid"]){
    const dest={...q,mode};
    const retry=(previousResponse,previousMode)=>annotate(dest,mode==="local"?null:cfg,
      {mode,useCache:false,previousMode,previousResponse,providerCall:async()=>({payload:{},log:{}})});
    for(const [original,receipt] of [[prior,await retry(prior)],[web,await retry(web,"model")]]){
      validateResponse(dest,receipt);
      assert.deepEqual(receipt.layers.keywords,original.layers.keywords);
      assert.equal(receipt.modelSentenceReview,undefined);
    }
    await assert.rejects(retry(web),{code:"invalidReview"});
  }
});
test("a valid conflicting index explains a missing row without retaining its rejected label",async()=>{
  const r=await run([data()]);
  const gap={start:9,end:14,expected:1,returned:0,blockStart:0,blockEnd:14,code:"ordinalConflict"};
  assert.deepEqual(r.execution.modelSentenceGaps,{intent:[gap],sentiment:[gap]});
  for(const edit of [g=>g.start=0,g=>g.end++,g=>g.expected=0,g=>g.returned=1,g=>g.returned=99,
      g=>g.blockStart=1,g=>g.blockEnd=15,g=>g.code="missingField",g=>g.label="REQUEST"]){
    const changed=structuredClone(r);edit(changed.execution.modelSentenceGaps.intent[0]);
    assert.throws(()=>validateResponse(request,changed),{code:"invalidReview"});
  }
  const old=structuredClone(r);delete old.execution.modelSentenceGaps;validateResponse(request,old);
  const retry=await run([data(),Object.assign(new Error(),{code:"providerUnavailable"})],true);
  assert.equal(retry.execution.modelSentenceGaps,undefined);
  const bad=data();bad.intent[2][2]=88;
  const malformed=await run([bad]);assert.equal(malformed.execution.modelSentenceGaps?.intent,undefined);
});
test("an absent field is distinct from a present malformed field and an unread reply",async()=>{
  const part=x=>x.repeat(31)+"。";
  const q={...request,text:part("甲")+part("乙")+part("丙"),tasks:["intent","keywords"]};
  for (const issue of ["absent","null","mixed","read","unknown","timeout"]){
    const r=await annotate(q,{...cfg,maxOutputTokens:512},{mode:"model",modelReview:true,useCache:false,
      providerCall:async(c,t)=>{
        if(t[0]==="乙"&&issue==="timeout")throw Object.assign(new Error(),{code:"timeout"});
        const payload={keywords:[t[0]]};
        if(t[0]!=="乙")payload.intentLabels=["INFORM"];
        else if(issue==="null")payload.intent=null;
        else if(issue==="unknown")payload.intentLabels=["INVALID"];
        else if(issue==="mixed")payload.intent_labels=null;
        else if(issue==="read")payload.intent=[];
        return {payload,log:{}};
      }});
    validateResponse(q,r);
    assert.equal(r.layers.intent.status,"failed");
    assert.equal(r.modelSentenceReview.tasks.intent.items.length,2);
    assert.deepEqual(r.execution.modelSentenceGaps,issue==="absent"?{intent:[{code:"missingField",start:32,end:64}]}:undefined);
  }
});
test("complete block join distinguishes duplicate sentence readings and excludes split fragments",async()=>{
  const q={...request,text:"月光。月光。",tasks:["intent","keywords"]};
  const p={intent:[[0,"INFORM",0],[1,"OTHER",0]],keywords:["月光"]};
  for(const mode of ["local","model","hybrid"]){
    const input={...q,mode};
    const r=await annotate(input,mode==="local"?null:cfg,{mode,useCache:false,modelReview:true,
      providerCall:async()=>{if(mode==="local")assert.fail();return {payload:structuredClone(p),log:{}};}});
    validateResponse(input,r);
    if(mode==="model")assert.equal(r.execution.modelSentenceGaps.intent[0].expected,1);
    else assert.equal(r.execution.modelSentenceGaps,undefined);
  }
});
