import test from 'node:test'
import assert from 'node:assert/strict'
import {annotate} from './agent.js'
import {positions,validateResponse} from './contract.js'
import {groundEntities} from './modelOutput.js'
import {sourceSentences} from './grounding.js'
import {hybridFallbackSummary} from '../frontend/src/annotationPresentation.js'
const flag='SEMANOTE_HYBRID_NER_RECOVERY'
const config={id:'fixture',model:'fixture',apiKey:'not-a-key',baseUrl:'https://example.invalid/v1',timeoutSeconds:10}
const text='赵宁在武汉归还画册。'
const at=(t,w)=>positions(t,w)[0]
const local={engine:'hanlp-portable-1.8.6',stages:{rows:'ready'},rows:[[0,2,'PERSON'],[3,5,'LOCATION']]}
const req=(mode,t=text,tasks=['ner','paragraphs'])=>({requestId:'synthetic-unanchored',revisionId:'synthetic-1',text:t,tasks,mode})
const rows=layer=>layer.result?.items.map(({itemText,label,spans})=>({itemText,label,spans}))
async function run(mode,reply,{on=false,t=text,nlp=local,prior=null,autoRepair=false,tasks=['ner','paragraphs']}={}){
 const old=process.env[flag]
 try{
  process.env[flag]=on?'1':'0'
  const r=req(mode,t,tasks)
  const result=await annotate(r,mode==='local'?null:config,{mode,localNlp:nlp,previousResponse:prior,useCache:false,autoRepair,
   providerCall:async(c,x)=>{if(typeof reply==='function')return reply(x);return {payload:{ner:reply},log:{}}}})
  validateResponse(r,result)
  return result
 }finally{if(old===undefined)delete process.env[flag];else process.env[flag]=old}
}
test('whole-document absent literal rows only: preserve exact independently validated local result and failed external provenance',async()=>{
 const invalid=[['原文完全不存在的外星人','PERSON',0]]
 const base=await run('local',()=>assert.fail('remote in local'))
 const off=await run('hybrid',invalid),on=await run('hybrid',invalid,{on:true})
 assert.equal(off.layers.ner.status,'failed')
 assert.equal(off.layers.ner.error.code,'sourceMismatch')
 assert.equal(on.layers.ner.status,'success')
 assert.deepEqual(rows(on.layers.ner),rows(base.layers.ner))
 assert.deepEqual(on.execution.remoteNerRejected,{reason:'sourceMismatch',rejected:1,acceptedRemoteRows:0,localSource:'independentValidated',scope:'allLiteralRowsAbsent'})
 const attempts=on.layers.ner.attempts
 assert.deepEqual(attempts.map(x=>[x.provider,x.status]),[['fixture','failed'],['local','success']])
 assert.equal(attempts[0].error.code,'sourceMismatch')
 assert.equal(on.execution.localFallbackReasons.ner,'unanchoredProviderEntities')
 assert.match(hybridFallbackSummary({request:req('hybrid'),response:on,state:on.status}),/已拒绝无原文依据/)
 for(const mutate of [x=>x.execution.remoteNerRejected.rejected=0,x=>x.execution.remoteNerRejected.acceptedRemoteRows=1,
   x=>x.execution.remoteNerRejected.extra='forged',x=>x.layers.ner.attempts[0].status='success',x=>x.layers.ner.attempts.at(-1).provider='fixture']){
  const bad=structuredClone(on);mutate(bad);assert.throws(()=>validateResponse(req('hybrid'),bad),e=>e.code==='invalidLocalNerRejectionReceipt')
 }
})
test('genuine valid partial candidates, misplacement, unsupported/ambiguous labels, malformed ordinal and lack of local evidence stay fail-closed',async()=>{
 const fake=['不存在的演员','PERSON',0]
 const cases=[
  [['赵宁','PERSON',0],fake],
  [['赵宁','UNKNOWN',0],fake],
  [['不存在的演员','PERSON',9]],
  [['不存在的演员','PERSON',999,0]],
  [[99,'PERSON',0],fake],
 ]
 for(const reply of cases){
  const o=await run('hybrid',reply,{on:true})
  assert.equal(o.layers.ner.status,'failed')
  assert.equal(o.execution.remoteNerRejected,undefined)
 }
 for(const nlp of [null,{...local,stages:{rows:'failed'}},{...local,rows:[]}]){
  const o=await run('hybrid',[fake],{on:true,nlp})
  assert.equal(o.layers.ner.status,'failed');assert.equal(o.execution.remoteNerRejected,undefined)
 }
 const refuse=await run('hybrid',()=>{throw Object.assign(Error('fixture'),{code:'providerRefusal'})},{on:true})
 assert.equal(refuse.layers.ner.status,'failed');assert.equal(refuse.execution.remoteNerRejected,undefined)
 const prior=await run('hybrid',[fake]);const retry=await run('hybrid',[fake],{on:true,prior})
 assert.equal(retry.layers.ner.status,'failed');assert.equal(retry.execution.remoteNerRejected,undefined)
 const pure=await run('model',[fake],{on:true})
 assert.equal(pure.layers.ner.status,'failed');assert.equal(pure.execution.remoteNerRejected,undefined)
 const localon=await run('local',()=>assert.fail(),{on:true});const localoff=await run('local',()=>assert.fail())
 assert.deepEqual(rows(localon.layers.ner),rows(localoff.layers.ner))
})
test('a source mismatch in one chunk is not a wholly absent document literal; canonical-equivalent source also blocks the new route',()=>{
 const chunk='赵宁在武汉。',full='赵宁在武汉。李青在杭州。'
 const localrows=groundEntities([['李青','PERSON',0]],chunk,sourceSentences(chunk),[],full)
 assert.equal(localrows.error,'sourceMismatch');assert.equal(localrows.whollyUnanchoredLiteralRejects,0)
 const canonical=groundEntities([['é','PERSON',0]],chunk,sourceSentences(chunk),[],full+'é。')
 assert.equal(canonical.error,'sourceMismatch');assert.equal(canonical.whollyUnanchoredLiteralRejects,0)
 const absent=groundEntities([['不存在','PERSON',0]],chunk,sourceSentences(chunk),[],full)
 assert.equal(absent.whollyUnanchoredLiteralRejects,1)
 const wrongOrdinal=groundEntities([['不存在','PERSON',1]],chunk,sourceSentences(chunk),[],full)
 assert.equal(wrongOrdinal.whollyUnanchoredLiteralRejects,0)
})

test('single-attempt recovery uses the independent local result captured before the provider call', async () => {
  const evidence = structuredClone(local);
  const baseline = await run('local', () => assert.fail('unexpected remote call'));
  const result = await run('hybrid', async () => {
    evidence.rows = [[0, 2, 'ORGANIZATION']];
    evidence.stages.rows = 'failed';
    return {payload: {ner: [['没有出现过的人名', 'PERSON', 0]]}, log: {}};
  }, {on: true, nlp: evidence});
  assert.equal(result.layers.ner.status, 'success');
  assert.deepEqual(rows(result.layers.ner), rows(baseline.layers.ner));
  const [remoteAttempt, localAttempt] = result.layers.ner.attempts;
  assert.equal(localAttempt.provider, 'local');
  assert.ok(Date.parse(localAttempt.finishedAt) <= Date.parse(remoteAttempt.startedAt));
});
