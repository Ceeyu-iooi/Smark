import test from 'node:test';
import assert from 'node:assert/strict';
import {annotate} from './agent.js';
import {validateResponse} from './contract.js';
import {reconcileCoactors} from './localStructure.js';
import {assertions} from './taxonomy.js';

const text='刘萍与徐勇联合设计了护栏。';
const frame={subjects:[[0,2],[3,5]],predicate:[7,9],object:[10,12],span:[0,13]};
test('taxonomy subject is corrected by an exact complete coordinated local frame, not by lexical splitting',async()=>{
 const req={requestId:'coord',revisionId:'r',text,tasks:['events','relations'],mode:'local'};
 const result=await annotate(req,null,{mode:'local',useCache:false,localNlp:{frames:[frame]}});
 validateResponse(req,result);
 assert.equal(result.execution.networkCalls,0);
 assert.deepEqual(result.layers.events.result.items[0].roles.subject.map(x=>x.spans[0].start),[0,3]);
 assert.deepEqual(result.layers.relations.result.items.map(x=>[x.subject.itemText,x.object.itemText]),[['刘萍','护栏'],['徐勇','护栏']]);
});
test('requires exact old predicate, patient, syntax and local-only context; does not split names on conjunction alone',()=>{
 const source=assertions('relations',text);
 for(const nlp of [{},{frames:[frame]},{localOnly:true,frames:[]},{localOnly:true,frames:[{...frame,object:[10,11]}]}])assert.deepEqual(reconcileCoactors('relations',text,source,nlp),source);
 for(const items of [[{...source[0],label:'制作'}],[{...source[0],object:source[0].subject}]]){
   assert.deepEqual(reconcileCoactors('relations',text,items,{localOnly:true,frames:[frame]}),items)
 }
 const single='中和联合研究所设计了护栏。', row=assertions('relations',single);
 assert.deepEqual(reconcileCoactors('relations',single,row,{localOnly:true,frames:[[0,7,9,10,12]]}),row);
});

