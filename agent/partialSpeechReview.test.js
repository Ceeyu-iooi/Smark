import test from 'node:test';
import assert from 'node:assert/strict';
import {annotate} from './agent.js';
import {validateResponse} from './contract.js';
import {modelPartialSpeech,assemblePartialSpeech,sentenceRanges} from './partialSpeechReview.js';
const c={id:'fixture',model:'fixture',apiKey:'offline',baseUrl:'https://example.org/v1',timeoutSeconds:10};
const request=(text,mode='hybrid',tasks=['intent','sentiment','paragraphs'])=>({text,mode,tasks,requestId:'synthetic-1228',revisionId:'v'});
const rows=items=>items.map(({label,spans})=>[label,spans[0].start,spans[0].end]);
async function invoke(req,payload,opts={}){const r=await annotate(req,req.mode==='local'?null:c,{mode:req.mode,useCache:false,providerCall:async()=>({payload,log:{}}),...opts});validateResponse(req,r);return r;}

test('local mode returns exact candidates before and after unknown sentence, no provider call or false layer success',async()=>{
 const q=request('订单已经提交。体感有点玄。订单已经提交。','local');
 const r=await invoke(q,null,{providerCall:assert.fail});
 for(const task of ['intent','sentiment']){
  assert.equal(r.layers[task].status,'failed');assert.equal(r.layers[task].result,null);
  const review=r.partialSpeechReview.tasks[task];assert.equal(review.source,'local');
  assert.deepEqual(review.missing,[{start:7,end:13}]);assert.deepEqual(rows(review.items),[[task==='intent'?'INFORM':'NEUTRAL',0,7],[task==='intent'?'INFORM':'NEUTRAL',13,20]]);
 }
 assert.equal(r.layers.paragraphs.status,'success');assert.equal(r.execution.networkCalls,0);
});
test('hybrid accepts only explicit local/remote anchored candidates; unknown sentence gap remains visible',async()=>{
 const q=request('订单已经提交。体感有点玄。订单已经提交。');
 const r=await invoke(q,{intentLabels:[[0,'INFORM'],[2,'INFORM']],sentimentLabels:[[0,'NEUTRAL'],[1,'bogus']]});
 assert.equal(r.layers.intent.status,'failed');assert.equal(r.layers.sentiment.status,'failed');
 for(const task of ['intent','sentiment']){
  const d=r.partialSpeechReview.tasks[task];assert.equal(d.source,'hybrid');assert.equal(d.items.length,2);assert.deepEqual(d.missing,[{start:7,end:13}]);
 }
 assert.equal(r.execution.networkCalls,1);assert.equal(r.layers.paragraphs.status,'success');
});
test('model partial extraction does not guess short anonymous array, disagreeing aliases or repeated quote occurrence',()=>{
 const text='🌱甲。乙。乙。';const u=sentenceRanges(text);
 assert.deepEqual(modelPartialSpeech('sentiment',{sentimentLabels:['POSITIVE','NEUTRAL']},text),[]);
 assert.deepEqual(rows(modelPartialSpeech('sentiment',{sentimentLabels:['POSITIVE',null,'NEGATIVE']},text)),[['POSITIVE',0,3],['NEGATIVE',5,7]]);
 assert.deepEqual(rows(modelPartialSpeech('intent',{intent:[['乙。','INFORM',1],['乙。','INFORM']]},text)),[['INFORM',5,7]]);
 assert.deepEqual(modelPartialSpeech('intent',{intentLabels:[[0,'INFORM']],intent_labels:[[0,'REQUEST']]},text),[]);
 assert.deepEqual(modelPartialSpeech('intent',{intentLabels:[[0,'INFORM'],[0,'REQUEST']]},text),[]);
 assert.equal(u.length,3);
});
test('assembler rejects clipped fragments and conflicting local/remote classes rather than relabeling',()=>{
 const text='🌱甲。乙。丙。';const remote=modelPartialSpeech('sentiment',{sentimentLabels:[[0,'POSITIVE'],[1,'NEGATIVE']]},text);
 const local=modelPartialSpeech('sentiment',{sentimentLabels:[[1,'POSITIVE'],[2,'NEUTRAL']]},text);
 const merged=assemblePartialSpeech('sentiment',text,remote,local);
 assert.deepEqual(rows(merged.items),[['POSITIVE',0,3],['NEUTRAL',5,7]]);assert.deepEqual(merged.missing,[{start:3,end:5}]);
 assert.equal(assemblePartialSpeech('sentiment',text,[{itemText:'甲。',label:'NEUTRAL',spans:[{start:1,end:3,surfaceText:'甲。'}]}],[]),null);
});
test('contract rejects source/label/partition tampering, pure model behavior unchanged',async()=>{
 const q=request('订单已经提交。体感有点玄。','local'),r=await invoke(q,null,{providerCall:assert.fail});
 for(const tamper of [d=>d.revisionId='old',d=>d.tasks.intent.items[0].spans[0].start=1,d=>d.tasks.sentiment.items[0].label='OTHER',d=>d.tasks.intent.missing=[],d=>d.tasks.intent.source='model',d=>d.tasks.intent.items.push(d.tasks.intent.items[0])]){
  const v=structuredClone(r);tamper(v.partialSpeechReview);assert.throws(()=>validateResponse(q,v),{code:'invalidReview'});
 }
 const m=request(q.text,'model');const actual=await invoke(m,{intentLabels:[[0,'INFORM']],sentimentLabels:[[0,'NEUTRAL']]});
 assert.equal(actual.partialSpeechReview,undefined);assert.equal(actual.layers.intent.status,'failed');
});
test('successful full coverage does not introduce draft or change automatic success',async()=>{
 const q=request('订单已经提交。系统运行正常。','hybrid');const r=await invoke(q,{intentLabels:['INFORM','INFORM'],sentimentLabels:['NEUTRAL','NEUTRAL']});
 assert.equal(r.status,'success');assert.equal(r.partialSpeechReview,undefined);
});

test('synthetic legal identity lines and one unresolved sentence retain five exact local candidates in each speech layer',async()=>{
  const text='原告陈某7，男，1993年5月12日出生，汉族，住云溪市新桥路。委托代理人林某，青禾律师事务所律师。被告周某8，女，1991年4月2日出生，汉族，住云溪市星河街。原告陈某7请求被告周某8返还借款人民币八千元。该项陈述的具体情况有待核实。本院依法受理本案。';
  const req=request(text,'local'),out=await invoke(req,null,{providerCall:assert.fail});
  for(const task of ['intent','sentiment']){
    const review=out.partialSpeechReview.tasks[task];assert.equal(out.layers[task].status,'failed');assert.equal(review.items.length,5);
    assert.equal(review.missing.length,1);assert.equal(Array.from(text).slice(review.missing[0].start,review.missing[0].end).join(''),'该项陈述的具体情况有待核实。');
  }
  assert.equal(out.execution.networkCalls,0);
});

test('multi-chunk hybrid preserves all other validated sentences when one chunk has an incomplete label vector',async()=>{
  const text=Array.from({length:18},(_,i)=>`第${i+1}段，云溪项目负责人向实验小组介绍第${i+1}项设备参数。`).join('');
  const req=request(text,'hybrid',['intent','paragraphs']);let calls=0;
  const out=await annotate(req,{...c,maxOutputTokens:2048},{mode:'hybrid',useCache:false,providerCall:async(_,fragment)=>{
    calls++;return {payload:{intentLabels:sentenceRanges(fragment).map((s,i)=>fragment.includes('第9段')&&i===0?null:'INFORM')},log:{}};
  }});
  validateResponse(req,out);assert.ok(calls>1);assert.equal(out.layers.intent.status,'failed');
  assert.equal(out.partialSpeechReview.tasks.intent.items.length,17);assert.equal(out.partialSpeechReview.tasks.intent.missing.length,1);assert.equal(out.layers.paragraphs.status,'success');
});
