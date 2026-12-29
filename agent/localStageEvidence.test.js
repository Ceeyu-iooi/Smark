import test from "node:test";
import assert from "node:assert/strict";
import { annotate } from "./agent.js";
import { validateResponse } from "./contract.js";
import { localItems } from "./localAnnotation.js";

const text = "李青寄信。";
const base = {
  engine:"hanlp-portable-1.8.6",
  tokens:[["李青","nr"],["寄","v"],["信","n"],["。","w"]],
  keywords:["寄信"],
  rows:[[0,2,"PERSON"]],
};
const ready = {tokens:"ready",keywords:"ready",rows:"ready"};
const fixtureConfig = {id:"stages",model:"mock",apiKey:"not-a-key",baseUrl:"https://example.invalid",timeoutSeconds:10};
const request = (mode,tasks=["segmentation","pos","keywords","ner","paragraphs"]) =>
  ({requestId:"stage-fixture",revisionId:"same-source",text,tasks,mode});
const code = (expected) => (error) => error.code===expected;
const cleanLayer = ({status,error,result}) => ({
  status,error,items:result?.items?.map(({itemId,tokenItemId,...item})=>item),
});
const noProvider = () => assert.fail("pure local mode may not call provider");

test("local failed stage exposes unavailability, not an empty successful answer", async () => {
  const wanted = request("local");
  const expected = await annotate(wanted,null,{mode:"local",localNlp:base,providerCall:noProvider});
  for (const [field,fails] of Object.entries({keywords:["keywords"],rows:["ner"],tokens:["segmentation","pos"]})) {
    const nlp = {...base,stages:{...ready,[field]:"unavailable"}};
    // Deliberately leave stale arrays present: stage status is authoritative.
    const result = await annotate(wanted,null,{mode:"local",localNlp:nlp,providerCall:noProvider});
    validateResponse(wanted,result);
    for (const task of wanted.tasks) {
      if (fails.includes(task)) {
        assert.equal(result.layers[task].status,"failed");
        assert.equal(result.layers[task].result,null);
        assert.ok(["localNlpUnavailable","posDependencyMismatch"].includes(result.layers[task].error.code));
      } else assert.deepEqual(cleanLayer(result.layers[task]),cleanLayer(expected.layers[task]));
    }
    assert.equal(result.execution.networkCalls,0);
  }
});

test("successful empty is distinct from unavailable or unproven NER", () => {
  const successful = {...base,rows:[],keywords:[],stages:ready};
  assert.deepEqual(localItems("ner",text,successful),[]);
  assert.deepEqual(localItems("keywords",text,successful),[]);
  assert.throws(()=>localItems("ner",text,{...successful,stages:{...ready,rows:"unavailable"}}),code("localNlpUnavailable"));
  assert.throws(()=>localItems("ner",text,{...successful,stages:{tokens:"ready"}}),code("localNlpUnavailable"));
  assert.throws(()=>localItems("ner",text,{...successful,rows:null}),code("localNlpUnavailable"));
  const onlySidecar={...successful,stages:{...ready,rows:"unavailable"},uie:{state:"ready",rows:[[0,2,"PERSON"]]}};
  assert.deepEqual(localItems("ner",text,onlySidecar).map(x=>x.itemText),["李青"]);
});

test("healthy hybrid and model-only retain identical hints, results and call counts", async () => {
  const cases = [base,{...base,stages:ready},{...base,stages:{...ready,keywords:"unavailable"},keywords:undefined}];
  for (const mode of ["hybrid","model"]) {
    const req=request(mode,["ner","paragraphs"]);
    const receipts=[];
    for (const localNlp of cases) {
      const hints=[];
      const out=await annotate(req,fixtureConfig,{mode,useCache:false,localNlp,providerCall:(_,t,tasks,ctx)=>{
        hints.push([tasks,ctx.mentions]);return {payload:{ner:[["李青","PERSON",0]]},log:{}};
      }});
      validateResponse(req,out);
      receipts.push({layers:Object.values(out.layers).map(cleanLayer),calls:out.execution.networkCalls,hints});
    }
    assert.deepEqual(receipts[1],receipts[0]);
    assert.deepEqual(receipts[2],receipts[0]);
    assert.equal(receipts[0].calls,1);
    if(mode==="model")assert.equal(receipts[0].hints[0][1],undefined);
  }
});

test("unavailable Java hints cannot substantiate local or hybrid relation/event fallback", async()=>{
  const source="📄陈海宁把材料交给李梅。";
  const legacy={engine:"hanlp-portable-1.8.6",rows:[[1,4,"PERSON"],[9,11,"PERSON"]]};
  for(const mode of ["local","hybrid","model"]){
    for(const evidence of [legacy,{...legacy,stages:{rows:"ready"}},{...legacy,stages:{rows:"unavailable"}},
      {...legacy,stages:{tokens:"ready"}}]){
      const req={...request(mode,["ner","relations","events"]),text:source};
      let calls=0;
      const failedModel=()=>{calls++;throw Object.assign(new Error("fixture"),{code:"providerUnavailable"});};
      const out=await annotate(req,mode==="local"?null:fixtureConfig,{mode,useCache:false,localNlp:evidence,
        providerCall:mode==="local"?noProvider:failedModel});
      validateResponse(req,out);
      assert.equal(calls,mode==="local"?0:1);
      const expected=mode!=="model" && (evidence.stages===undefined||evidence.stages.rows==="ready")?"success":"failed";
      for(const task of ["relations","events"]) assert.equal(out.layers[task].status,expected,mode+":"+task);
    }
  }
});
