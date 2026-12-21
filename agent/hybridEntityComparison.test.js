import test from "node:test";
import assert from "node:assert/strict";
import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";

const text="🎒朱明到了武汉。朱明又去了广州。";
const evidence={engine:"hanlp-portable-1.8.6",rows:[[1,3,"PERSON"],[5,7,"LOCATION"],[8,10,"PERSON"],[13,15,"LOCATION"]]};
const cfg={id:"fixture",model:"offline",apiKey:"dummy",baseUrl:"https://example.invalid",timeoutSeconds:10,maxOutputTokens:2048};
const run=async (mode, rows, opts={})=>{
  const request={requestId:"fixture",revisionId:"r",tasks:["ner","paragraphs"],text,mode};
  let calls=0;
  const out=await annotate(request,mode==="local"?null:cfg,{mode,localNlp:evidence,useCache:false,
    providerCall:()=>{assert.notEqual(mode,"local");calls++;if(!rows)throw Object.assign(Error("fixture"),{code:"invalidJson"});return {payload:{ner:rows},log:{}};},...opts});
  assert.equal(calls,mode==="local"?0:1);validateResponse(request,out);return out;
};
test("a valid hybrid response displays exact Unicode coordinates of missing local occurrences, without writing them into the layer",async()=>{
  const rows=[["朱明","PERSON",0],["武汉","LOCATION",0]];
  const out=await run("hybrid",rows);
  assert.deepEqual(out.execution.localNerComparison,{count:2,rows:[{start:8,end:10,label:"PERSON"},{start:13,end:15,label:"LOCATION"}]});
  assert.deepEqual(out.layers.ner.result.items.map(v=>v.itemText),["朱明","武汉"]);
  assert.equal(out.status,"success");
  assert.equal((await run("model",rows)).execution.localNerComparison,undefined);
  assert.equal((await run("local",rows)).execution.localNerComparison,undefined);
});
test("do not show comparison for fallback, rejected rows, no HanLP evidence, or exact agreement",async()=>{
  const rows=[["朱明","PERSON",0],["武汉","LOCATION",0],["朱明","PERSON",1],["广州","LOCATION",0]];
  for(const out of [await run("hybrid",null),await run("hybrid",rows),
    await run("hybrid",[rows[0],["不存在","PERSON",0]]),await run("hybrid",[rows[0]],{localNlp:null})]){
    assert.equal(out.execution.localNerComparison,undefined);
  }
});
