import test from "node:test";
import assert from "node:assert/strict";
import {annotate} from "./agent.js";
import {enrichLocalStructure,structuralItems} from "./localStructure.js";
import {validateResponse} from "./contract.js";

const sentence="陈明购买了电脑。";
const frames=[[0,2,4,5,7],[8,10,12,13,15]];
const req={text:sentence.repeat(2),tasks:["relations","events"],mode:"local",requestId:"x",revisionId:"y"};

test("local SRL fallback resolves both occurrences without a remote provider",async()=>{
  const r=await annotate(req,null,{mode:"local",localNlp:{frames},useCache:false});
  validateResponse(req,r);
  assert.equal(r.execution.networkCalls,0);
  for(const k of req.tasks) {
    assert.equal(r.layers[k].status,"success");
    const [first,last]=r.layers[k].result.items;
    assert.equal(first.label,"购买");
    assert.equal((last.subject??last.roles.subject[0]).spans[0].start,8);
    assert.equal((last.object??last.roles.object[0]).spans[0].start,13);
  }
});

test("no guessed arguments, unattested verbs, quote, denial or invalid offsets",()=>{
  for(const text of ["陈明没有购买电脑。","陈明购买了电脑吗？","据说陈明购买了电脑。","陈明猜想了电脑。","陈明想购买了电脑。","陈明购买了电脑。她也是。"])
    assert.throws(()=>structuralItems("events",text,[frames[0]]));
  for(const f of [null,[],[[0,1,4,5,7]],[[0,2,4,5,6]],[[0,2,4,5,90]],[[0,2,4,5,"7"]]])
    assert.throws(()=>structuralItems("events",sentence,f));
});

test("model and hybrid never request structure, busy workers leave original hints intact", async()=>{
  const original={rows:[]};
  const flags=["SEMANOTE_DUAL_NLP","SEMANOTE_UIE_HINTS"];
  const old=flags.map(k=>process.env[k]);
  try{
    flags.forEach(k=>process.env[k]="1");
    for(const mode of ["model","hybrid"])
      assert.equal(await enrichLocalStructure({...req,mode},original,null,()=>assert.fail()),original);
    assert.equal(await enrichLocalStructure(req,original,null,async()=>null),original);
    assert.deepEqual((await enrichLocalStructure(req,original,null,async()=>({frames}))).frames,frames);
  }finally{
    flags.forEach((k,i)=>old[i]===undefined?delete process.env[k]:process.env[k]=old[i]);
  }
});
