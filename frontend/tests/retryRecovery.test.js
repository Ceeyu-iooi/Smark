import test from 'node:test';
import assert from 'node:assert/strict';
import {createRetryRecovery} from '../src/retryRecovery.js';
const err=(status,code)=>Object.assign(new Error(code),{status,code});
const input={documentId:'d',revisionId:'r',previousJobId:'p',tasks:['ner'],mode:'model',provider:'demo',remoteConsent:true,autoRepair:true};
const record=(b)=>({id:b.requestId,documentId:'d',revisionId:'r',previousJobId:'p',request:{mode:b.mode,autoRepair:b.autoRepair===true},provider:b.provider});
const storage=()=>{const map=new Map();return {getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k),get size(){return map.size;},values:map.values.bind(map)};};
test('lost receipt survives close/reload: changing route only opens the accepted child, never sends current settings',async()=>{
  const tab=storage(),posts=[];let seen,down=true;
  const send=async(_,b)=>{posts.push(b);seen=record(b);throw err(503,'offline')};
  const read=async()=>{if(down)throw err(503,'offline');return seen};
  const build=()=>createRetryRecovery(send,read,{viewer:'v',storage:()=>tab,issueId:()=> 'known'});
  await assert.rejects(build()(input),{code:'unconfirmedSubmission'});
  assert.equal(tab.size,1);assert.deepEqual([...tab.values()],['known']);
  await assert.rejects(build()({...input,mode:'hybrid'}),{code:'unconfirmedSubmission'});
  down=false;
  assert.deepEqual(await build()({...input,mode:'local',provider:'local',remoteConsent:false}),{id:'known',recovered:true,mode:'model',provider:'demo'});
  assert.equal(posts.length,1);assert.equal(tab.size,0);
});
test('404 after lost receipt reuses exact ID for explicit new choice; server conflict recovers previous winner',async()=>{
  for(const race of [false,true]){
    const posts=[];let winner, reads=0;
    const submit=createRetryRecovery(async(_,b)=>{posts.push(b);
      if(posts.length===1){if(race)winner=record(b);throw err(503,'lost');}
      if(race)throw err(409,'requestIdConflict');return record(b);},
      async()=>{if(++reads===1)throw err(503,'lost');if(reads===2)throw err(404,'missing');return winner;},{issueId:()=> 'first'});
    await assert.rejects(submit(input),{code:'unconfirmedSubmission'});
    const ret=await submit({...input,mode:'local',provider:'local',remoteConsent:false});
    assert.deepEqual(posts.map(b=>[b.requestId,b.mode,b.remoteConsent]),[['first','model',true],['first','local',false]]);
    assert.equal(posts[1].autoRepair,undefined);assert.equal(ret.recovered,race);
    if(race)assert.equal(ret.mode,'model');
  }
});
test('first definite rejection permits new intent with its own UUID and fresh flags',async()=>{
 let n=0;const calls=[];
 const submit=createRetryRecovery(async(_,b)=>{calls.push(b);if(calls.length===1)throw err(400,'invalidProvider');return record(b);},assert.fail,{issueId:()=>String(++n)});
 await assert.rejects(submit(input),{code:'invalidProvider'});
 assert.deepEqual(await submit({...input,mode:'local',provider:'local',remoteConsent:false}),{id:'2',recovered:false});
 assert.equal(calls[1].remoteConsent,false);assert.equal(calls[1].autoRepair,undefined);
});
test('wrong parent, document, revision or unknown mode cannot satisfy an unresolved attempt',async()=>{
 for(const bad of [{previousJobId:'x'},{documentId:'x'},{revisionId:'x'},{id:'x'},{request:{mode:'unknown'}}]){
  let posts=0;
  const submit=createRetryRecovery(async()=>{posts++;throw err(503,'x');},async()=>({...record({requestId:'i',provider:'demo',mode:'model'}),...bad}),{issueId:()=> 'i'});
  await assert.rejects(submit(input),{code:'unconfirmedSubmission'});
  await assert.rejects(submit({...input,mode:'hybrid'}),{code:'unconfirmedSubmission'});
  assert.equal(posts,1);
 }
});
