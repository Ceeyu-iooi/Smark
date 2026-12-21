import assert from 'node:assert/strict';
import test from 'node:test';
import { countExact,keysFromGold,keysFromPrediction,newLayer,quantile,rates,recordLayer } from './metrics.mjs';
import { options,selectDev } from './run.mjs';
import { fixtures } from './fixtures.mjs';
import { docKey,splitForKey } from '../research-corpus/audit.mjs';
import { readFile } from 'node:fs/promises';

test('研究：受限语料不能用远程开关，名为合成的路径也不接受',()=>{
  assert.throws(()=>options(['--corpus','synthetic.csv','--remote-synthetic']),/local-only/);
  assert.throws(()=>options(['--limit','0']));
  assert.throws(()=>options(['--max-calls','100']));
});
test('研究：公开语料汇总不带受限文本、文书摘要或无金标分数',async()=>{
  const r=JSON.parse(await readFile(new URL('../../frontend/public/research/annotation-benchmark-corpus.json',import.meta.url),'utf8'));
  assert.equal(r.datasetFingerprint,null);
  assert.equal(r.split,'dev');
  assert.equal(r.modes.hybrid.measurement,'not-run');
  assert.equal(r.modes.model.measurement,'not-run');
  assert.deepEqual(Object.values(r.modes.local.layers).map(x=>x.micro),Array(11).fill(null));
  assert.doesNotMatch(JSON.stringify(r),/"(?:text|spans|itemText|records|apiKey|docKey|documentId|predictions)"\s*:/u);
});
test('研究：每个已标注探针的词面、序号和码点可以唯一定位',()=>{
  for(const {gold,text} of fixtures)for(const [task,items] of Object.entries(gold))
    assert.equal(keysFromGold(task,text,items).length,items.length);
});
test('研究：不合并同名不同位置，不交换有向关系主客体，避免重复计分',()=>{
  const text='📝甲某和甲某。';
  const expected=keysFromGold('relations',text,[{label:'见面',subject:['甲某',0],object:['甲某',1]}]);
  const head={spans:[{start:1,end:3}]},tail={spans:[{start:4,end:6}]};
  const pair=(a,b)=>({label:'见面',spans:[{start:1,end:7}],subject:a,object:b});
  const predicted=keysFromPrediction('relations',[pair(head,tail),pair(head,tail),pair(tail,head)]);
  assert.deepEqual(countExact(expected,predicted),{tp:1,fp:2,fn:0});
  assert.throws(()=>keysFromGold('ner',text,[{label:'PERSON',span:'甲某'}]),/Ambiguous/);
});
test('研究：失败保留分母；未标注、没有预测、双零分母三者分别处理',()=>{
  const state=newLayer(),failed={status:'failed',error:{code:'localNoEvidence'}};
  recordLayer(state,'ner',{text:'甲某'},failed);
  assert.equal(state.micro,null);
  recordLayer(state,'ner',{text:'甲某',gold:{ner:[{label:'PERSON',span:'甲某'}]}},failed);
  assert.equal(state.goldDocuments,1);assert.equal(state.failed,2);assert.equal(state.abstained,2);
  assert.deepEqual(state.micro,{tp:0,fp:0,fn:1,precision:null,recall:0,f1:0});
  assert.deepEqual(rates({tp:0,fp:0,fn:0}),{tp:0,fp:0,fn:0,precision:null,recall:null,f1:null});
  assert.equal(quantile([11,5,7],.5),7);
});
test('研究：开发组选取顺序与原 CSV 行序无关，不把重复文本算作独立样本',()=>{
  const docs=Array.from({length:400},(_,i)=>'原创词'+String.fromCodePoint(0x4e20+i)).filter(x=>splitForKey(docKey(x))==='dev').slice(0,6);
  const csv=items=>'案件A,案件B,案件C\n'+items.map(x=>[x,x,x].join(',')).join('\n');
  assert.deepEqual(selectDev(csv(docs),3),selectDev(csv(docs.toReversed()),3));
});
