import test from 'node:test'
import assert from 'node:assert/strict'
import {annotate} from './agent.js'
import {positions,validateResponse} from './contract.js'
import {hybridFallbackSummary} from '../frontend/src/annotationPresentation.js'
const flag='SEMANOTE_HYBRID_NER_RECOVERY'
const text='赵宁在武汉归还画册。'
const cfg={id:'fixture',apiKey:'not-a-key',model:'fixture',baseUrl:'https://example.invalid/v1',timeoutSeconds:10,maxOutputTokens:1024}
const local={engine:'hanlp-portable-1.8.6',stages:{rows:'ready'},rows:[[0,2,'PERSON'],[3,5,'LOCATION']]}
const req=(mode,t=text)=>({requestId:'synthetic-repair',revisionId:'synthetic-v1',text:t,tasks:['ner','paragraphs'],mode,autoRepair:true})
const fake1=[['绝对不存在的角色甲','PERSON',0]],fake2=[['绝对不存在的角色乙','PERSON',0]]
const partial=[['赵宁','PERSON',0],...fake1]
const resultRows=v=>v.layers.ner.result?.items.map(({itemText,label,spans})=>({itemText,label,spans}))
async function run(sequence,{mode='hybrid',t=text,nlp=structuredClone(local),enabled=true,repair=true,prior=null,mutate=null,retryRepair=false}={}){
 const previous=process.env[flag];const calls=[]
 try{
  process.env[flag]=enabled?'1':'0'
  const q=req(mode,t)
  const v=await annotate(q,mode==='local'?null:cfg,{mode,localNlp:nlp,previousResponse:prior,autoRepair:repair,retryAutoRepair:retryRepair,useCache:false,
   providerCall:async(_cfg,chunk,tasks)=>{
    calls.push({chunk,tasks});
    mutate?.(nlp,calls.length)
    const answer=typeof sequence==='function'?sequence(chunk,calls):sequence[Math.min(calls.length-1,sequence.length-1)]
    if(typeof answer==='string')throw Object.assign(Error('fixture'),{code:answer})
    return {payload:answer===undefined?{}:{ner:answer},log:{}}
   }})
  validateResponse(q,v)
  return {v,calls,q}
 }finally{
  if(previous===undefined)delete process.env[flag];else process.env[flag]=previous
 }
}
test('all absent initial + repair may preserve exact pre-remote independently validated local result',async()=>{
 const original=await run([fake1,fake2],{enabled:false})
 const localOut=await run([],{mode:'local'})
 const {v,calls,q}=await run([fake1,fake2])
 assert.equal(original.v.layers.ner.status,'failed')
 assert.equal(v.layers.ner.status,'success')
 assert.deepEqual(resultRows(v),resultRows(localOut.v))
 assert.equal(calls.length,2);assert.equal(v.execution.repairCalls,1)
 assert.deepEqual(v.execution.remoteNerRepairJournal,{source:'validatedBeforeRemote',initialAttempts:1,repairAttempts:1,initialRejected:1,repairRejected:1,allWhollyAbsent:true})
 assert.deepEqual(v.execution.remoteNerRejected,{reason:'sourceMismatch',rejected:2,acceptedRemoteRows:0,localSource:'independentValidated',scope:'allLiteralRowsAbsent'})
 const phases=v.layers.ner.attempts
 assert.deepEqual(phases.map(a=>[a.phase??null,a.provider,a.status]),[['initial','fixture','failed'],['repair','fixture','failed'],[null,'local','success']])
 assert.ok(Date.parse(phases[2].finishedAt)<=Date.parse(phases[0].startedAt))
 assert.match(hybridFallbackSummary({request:q,response:v,state:v.status}),/首轮及补跑全部无原文依据/)
 for(const mutate of [
   x=>x.execution.remoteNerRepairJournal.initialRejected=0,
   x=>x.execution.remoteNerRepairJournal.repairAttempts=2,
   x=>x.execution.remoteNerRepairJournal.allWhollyAbsent=false,
   x=>x.layers.ner.attempts[0].phase='repair',
   x=>x.layers.ner.attempts[0].error.issues.sourceMismatch=9,
   x=>x.layers.ner.attempts[2].finishedAt='2099-01-01T00:00:00Z',
   x=>delete x.execution.remoteNerRejected,
   x=>delete x.execution.remoteNerRepairJournal,
 ]){
  const bad=structuredClone(v);mutate(bad);assert.throws(()=>validateResponse(q,bad),e=>['invalidLocalNerRepairJournal','invalidLocalNerRejectionReceipt'].includes(e.code))
 }
})
test('captures independent local receipt before provider or repair can mutate live evidence',async()=>{
 const baseline=(await run([],{mode:'local'})).v
 const nlp=structuredClone(local)
 const {v}=await run([fake1,fake2],{nlp,mutate:(live,i)=>{
  if(i===1){live.rows=[[0,2,'ORGANIZATION']];live.stages.rows='failed'}
 }})
 assert.equal(v.layers.ner.status,'success')
 assert.deepEqual(resultRows(v),resultRows(baseline))
 assert.equal(v.execution.remoteNerRepairJournal.source,'validatedBeforeRemote')
 assert.equal(nlp.stages.rows,'failed')
})
test('partial grounded, wrong occurrence/label/ID and unreadable repair stages cannot enter new local fallback',async()=>{
 const scenarios=[
  ['partial then absent',[partial,fake2]],
  ['absent then partial',[fake1,partial]],
  ['unknown lane then absent',[[['赵宁','UNKNOWN',0]],fake2]],
  ['absent then unknown label',[fake1,[['赵宁','UNKNOWN',0]]]],
  ['initial malformed ID then absent',[[[99,'PERSON',0]],fake2]],
  ['unreadable then absent',['invalidJson',fake2]],
  ['absent then unreadable',[fake1,'invalidJson']],
  ['partial then transport 503',[partial,'providerHttpError']],
  ['unknown then transport 503',[[['赵宁','UNKNOWN',0]],'providerHttpError']],
  ['absent then missing NER',[fake1,undefined]],
 ]
 for(const [name,sequence] of scenarios){
  const {v,calls}=await run(sequence)
  assert.equal(calls.length,2,name)
  assert.equal(v.layers.ner.status,'failed',name)
  assert.equal(v.execution.remoteNerRejected,undefined,name)
  assert.equal(v.execution.remoteNerRepairJournal,undefined,name)
 }
})
test('global occurrence mismatch, cache-equivalent valid chunk, old linked attempts, unavailable local anchors and pure model remain separate',async()=>{
 const t='赵宁在武汉。'+Array.from({length:28},(_,i)=>'编号'+i+'纸笺谈论纹样。').join('')+'小刘在杭州。'
 const nlp={...local,rows:[[0,2,'PERSON'],[positions(t,'小刘')[0],positions(t,'小刘')[0]+2,'PERSON']]}
 const moved=await run(chunk=>[[['赵宁','小刘'].find(w=>!chunk.includes(w))??'赵宁','PERSON',0]],{t,nlp})
 assert.equal(moved.v.layers.ner.status,'failed');assert.equal(moved.v.execution.remoteNerRepairJournal,undefined)
 const mixed=await run((chunk)=>chunk.includes('赵宁')?[]:fake1,{t,nlp})
 assert.equal(mixed.v.layers.ner.status,'failed');assert.equal(mixed.v.execution.remoteNerRepairJournal,undefined)
 for(const absent of [null,{...local,rows:[]},{...local,stages:{rows:'failed'}}]){
  const z=await run([fake1,fake2],{nlp:absent});assert.equal(z.v.layers.ner.status,'failed');assert.equal(z.v.execution.remoteNerRepairJournal,undefined)
 }
 const old=(await run([fake1],{enabled:false,repair:false})).v
 assert.equal(old.layers.ner.status,'failed')
 const linked=await run([fake1,fake2],{prior:old,retryRepair:true})
 assert.equal(linked.v.layers.ner.status,'failed');assert.equal(linked.v.execution.remoteNerRepairJournal,undefined)
 const pure=await run([fake1,fake2],{mode:'model'})
 assert.equal(pure.v.layers.ner.status,'failed');assert.equal(pure.v.execution.remoteNerRepairJournal,undefined)
 // A fully valid corrected remote reply remains its ordinary model result,
 // not a local fallback or a claimed conflict.
 const corrected=await run([fake1,[['赵宁','PERSON',0]]])
 assert.equal(corrected.v.layers.ner.status,'success');assert.equal(corrected.v.execution.remoteNerRepairJournal,undefined)
 assert.equal(corrected.v.layers.ner.attempts.at(-1).provider,'fixture')
})
