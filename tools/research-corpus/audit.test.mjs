import assert from 'node:assert/strict';
import test from 'node:test';
import { auditCorpus, docKey, splitForKey, quarantineKeys } from './audit.mjs';

const header = '\uFEFF案件A,案件B,案件C\r\n';
const source = `${header}“合成甲”,“合成乙”,“合成丙”\r\n“合成甲”,“合成乙”,“合成丙”\r\n“合成丙”,“合成丙”,“合成甲”`;
test('unique documents—not row positions—determine partitions', () => {
  const {summary,manifest} = auditCorpus(source);
  assert.equal(summary.occurrences, 9); assert.equal(summary.uniqueDocuments, 3);
  assert.equal(summary.duplicateTripletRows, 1); assert.equal(summary.repeatedWithinRow, 1);
  assert.equal(new Set(manifest.documents.map(d=>d.id)).size, 3);
  assert.equal(Object.values(summary.documentSplit).reduce((v,n)=>v+n,0), 3);
  assert.equal(Object.values(summary.withinSplitRows).reduce((v,n)=>v+n,summary.crossSplitRows), 3);
  for (const d of manifest.documents) assert.equal(d.split,splitForKey(d.id));
  assert.ok(!JSON.stringify(manifest).includes('合成')); assert.ok(!JSON.stringify(summary).includes(manifest.documents[0].id));
  assert.deepEqual(auditCorpus(source),auditCorpus(source.split('\r\n').slice(0,1).concat(source.split('\r\n').slice(1).reverse()).join('\r\n')));
});
test('quoted delimiters/newlines preserved; NFKC & whitespace duplicate groups stay together', () => {
  assert.equal(docKey('Ａ\n　Ｂ'), docKey('A B'));
  const a=auditCorpus(header+'"测试,甲",Ａ　Ｂ,"A\r\nB"');
  assert.equal(a.summary.uniqueRawDocuments, 3); assert.equal(a.summary.uniqueDocuments, 2);
  assert.equal(a.summary.repeatedWithinRow,1);
});
test('malformed data does not enter results or leak values in errors', () => {
  assert.throws(()=>auditCorpus('SecretLabel,x,y\nSecretText,x,y'), e=>/Expected/.test(e.message)&&!e.message.includes('Secret'));
  for (const tail of ['', 'x, ,z', 'a,b,c,d', '"bad']) assert.throws(()=>auditCorpus(header+tail));
  assert.throws(()=>splitForKey('not-a-digest'));
});
test('bins at exact thresholds use an unsigned 64-bit prefix', () => {
  const key = n => n.toString(16).padStart(16,'0')+'0'.repeat(48);
  assert.deepEqual([69n,70n,84n,85n,99n,100n,2n**63n+90n].map(n=>splitForKey(key(n))), ['train','dev','dev','test','test','train','test']);
});
test('entire numeric template families across partitions are ineligible; unrelated docs stay eligible', () => {
  const variations = Array.from({length:60},(_,i)=>`合成流水记录，${i}。`);
  const exemplar=variations[0], contrast=variations.find(s=>splitForKey(docKey(s))!==splitForKey(docKey(exemplar)));
  assert.ok(contrast);
  const {excluded,clusters} = quarantineKeys([exemplar,contrast,'合成天气记录。',exemplar]);
  assert.equal(clusters,1); assert.deepEqual([...excluded].sort(),[docKey(exemplar),docKey(contrast)].sort());
  const {manifest,summary}=auditCorpus(header+`${exemplar},${contrast},合成天气记录。`);
  assert.equal(manifest.documents.filter(x=>!x.eligible).length,2);
  assert.equal(Object.values(summary.eligibleDocumentSplit).reduce((x,y)=>x+y,0),1);
});
