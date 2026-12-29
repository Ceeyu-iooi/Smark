import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {annotate} from "./agent.js";
import {convertItems,toRaw,validateResponse} from "./contract.js";
import {localPartialAssertions} from "./localAssertionItems.js";
import {modelPartialSemantic,assembleNonSpeechDraft} from "./partialNonSpeech.js";
import {semanticSource} from "./grounding.js";
const cfg={id:"fixture",model:"fixture",baseUrl:"https://example.invalid/v1",apiKey:"offline",timeoutSeconds:10};
const nlp={engine:"hanlp-portable-1.8.6",stages:{rows:"ready"},rows:[[0,2,"PERSON"],[5,7,"PERSON"]]};
async function run(text,mode,tasks,payload,localNlp=nlp){
  const req={requestId:"partial",revisionId:"one",text,mode,tasks};
  const r=await annotate(req,mode==="local"?null:cfg,{mode,localNlp,useCache:false,
    providerCall:async()=>({payload:structuredClone(payload),log:{}})});
  validateResponse(req,r);return r;
}
const items=(r,t)=>r.editableDraft?.tasks[t]?.items??[];
test("semantic explicit indexed rows survive an invalid member without guessing coverage or labels",async()=>{
  const text="甲项。乙项。丙项。";
  const r=await run(text,"hybrid",["semantic","paragraphs"],{semanticLabels:{0:"TOPIC",1:"UNKNOWN",2:"CONCLUSION"}},null);
  assert.equal(r.layers.semantic.status,"failed");assert.equal(r.layers.paragraphs.status,"success");
  assert.deepEqual(items(r,"semantic").map(x=>[x.itemText,x.label]),[["甲项。","TOPIC"],["丙项。","CONCLUSION"]]);
  assert.deepEqual(r.editableDraft.tasks.semantic.issues.map(x=>x.reason),["unverifiedCandidate","missingSentence","unverifiedCandidate"]);
  const units=semanticSource(text).segments;
  assert.deepEqual(modelPartialSemantic({semanticLabels:["TOPIC"]},text,units),[]);
  assert.deepEqual(modelPartialSemantic({semanticLabels:{0:"TOPIC",1:"OTHER"},semantic_labels:{0:"CONCLUSION",1:"OTHER"}},text,units).map(x=>x.itemText),["乙项。"]);
  const numeric="3,000元。另有一项。";
  assert.equal(modelPartialSemantic({semanticLabels:{0:"TOPIC"}},numeric,semanticSource(numeric).segments)[0].itemText,"3,000元。");
});
test("unresolved remote role does not erase the other properly bound candidate",async()=>{
  const text="赵宁参观画展。周航欣赏瓷器。";
  const payload={relations:[[0,"参观","赵宁","画展"],[1,"欣赏","周航","不存在"]],
    events:[[0,"参观",{subject:["赵宁"],object:["画展"]}],[1,"欣赏",{subject:["周航"],object:["不存在"]}]]};
  const r=await run(text,"hybrid",["relations","events"],payload,null);
  for(const t of ["events","relations"]){
    assert.equal(r.layers[t].status,"failed");
    {
      assert.ok(items(r,t).some(x=>x.itemText.includes("赵宁")));
      assert.ok(items(r,t).every(x=>!JSON.stringify(x).includes("不存在")));
      assert.ok(items(r,t).every(x=>convertItems(t,toRaw(t,[x],text),text).length===1));
    }
  }
  // Direct candidate controls: invalid source and unsafe contradictory roles never publish.
  const good=convertItems("relations",[{itemText:"甲给乙。",label:"交给",subject:"甲",object:"乙"}],"甲给乙。");
  const fake=structuredClone(good[0]);fake.subject.spans[0].start=9;
  assert.equal(assembleNonSpeechDraft("relations","甲给乙。",{remote:[fake]}).items.length,0);
});
test("local full-document partial assertion binding uses complete statements only",()=>{
  const text="赵宁把合同交给孙林。还有不明文字吗？";
  const partial=localPartialAssertions("relations",text,null);
  assert.ok(partial.length>0);
  assert.equal(partial[0].subject.itemText,"赵宁");
  assert.equal(localPartialAssertions("relations","假设赵宁把合同交给孙林。结论未知。",nlp).length,0);
  assert.equal(localPartialAssertions("relations","“赵宁把合同交给孙林。”原话不确定。",nlp).length,0);
});
test("explicit local/model separation and manual entry without unsupported guesses",async()=>{
  const text="𠀀𠀁。";
  const r=await run(text,"local",["segmentation","pos","ner","relations","events","semantic","errors","keywords"],{},null);
  for(const [t,l] of Object.entries(r.layers)){
    if(l.status!=="failed")continue;
    const d=r.editableDraft?.tasks[t];
    assert.ok(d,t);assert.equal(d.source,"manual");
    assert.equal(d.items.length,0);assert.ok(d.issues.length);
  }
  const m=await run(text,"model",["ner"],{},null);assert.equal(m.editableDraft,undefined);
});
test("independently verified local candidate wins over conflicting remote candidate and exact bad span is discarded",()=>{
  const text="周航参会。";
  const l=convertItems("ner",[{itemText:"周航",label:"PERSON"}],text);
  const r=convertItems("ner",[{itemText:"周航",label:"ORGANIZATION"}],text);
  const wrong=structuredClone(l[0]);wrong.spans[0].end=1;
  const draft=assembleNonSpeechDraft("ner",text,{local:l,remote:[...r,wrong]});
  assert.equal(draft.source,"local");assert.deepEqual(draft.items.map(x=>x.label),["PERSON"]);
  assert.equal(assembleNonSpeechDraft("ner",text,{remote:[...l,...r]}).source,"manual");
});

test("real local bridge publishes scanned empty layers but keeps missing tools retryable",()=>{
  const request={requestId:"wire",revisionId:"bound",text:"𠀀𠀁。",mode:"local",tasks:["ner","semantic","events"]};
  const p=spawnSync(process.execPath,["agent/bridge.mjs"],{input:JSON.stringify({action:"annotate",request,remoteConsent:false}),
    env:{...process.env,SMARK_UIE_HINTS:"0",SMARK_DUAL_NLP:"0"},encoding:"utf8"});
  assert.equal(p.status,0,p.stdout+p.stderr);
  const r=JSON.parse(p.stdout);validateResponse(request,r);assert.equal(r.execution.networkCalls,0);
  assert.equal(r.editableDraft,undefined);
  assert.equal(r.layers.ner.status,"failed");
  assert.equal(r.layers.ner.error.code,"localNlpUnavailable");
  for(const task of ["events","semantic"]){
    assert.equal(r.layers[task].status,"success");
    assert.deepEqual(r.layers[task].result.items,[]);
    assert.equal(r.layers[task].attempts.at(-1).source,"abstained");
  }
});
