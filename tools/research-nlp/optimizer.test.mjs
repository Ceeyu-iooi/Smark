import test from 'node:test';
import assert from 'node:assert/strict';
import {design} from './features.mjs';
import {fit} from './optimizer.mjs';

test('future text changes labels only, features carry no strings',()=>{
  const a=design('晨光透过窗帘照进书房晨光透过窗帘照进书房');
  const b=design('晨光透过窗帘照进书房雨滴落在玻璃映出树影');
  assert.ok(a.flat().every(Number.isFinite));
  assert.deepEqual(a.map(x=>x.slice(0,10)),b.map(x=>x.slice(0,10)));
  assert.notDeepEqual(a,b);
});

test('holdout cannot affect model selection',()=>{
  const doc=design('晨光透过窗帘照进书房晨光透过窗帘照进书房');
  const run=test=>fit({groups:{train:[doc],dev:[doc],test:[test]}});
  const a=run(doc),b=run(doc.map(x=>[...x.slice(0,10),0]));
  assert.deepEqual(a.model,b.model);
  assert.deepEqual(a.report.epochs,b.report.epochs);
  assert.equal(a.report.epochs.at(-1).epoch,160);
  assert.notDeepEqual(a.report.test,b.report.test);
});
