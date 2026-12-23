import assert from "node:assert/strict";
import test from "node:test";
import {annotate} from "./agent.js";
import {validateResponse,positions} from "./contract.js";
import {alignCorrections,recordSemantics} from "./recordAlignment.js";
import {judgmentReconciler} from "./judgmentEvidence.js";
import {groundEntities,normalizePos} from "./modelOutput.js";
import {sourceSentences} from "./grounding.js";

const config={id:"test",model:"offline",baseUrl:"https://example.invalid",apiKey:"offline",timeoutSeconds:10};
const text="😀原告：张某1。被告：赵某2。本院查明，赵某2向张某1借款300元。原告向本院提出诉讼请求：请求判令被告还款。";
const hints=(s,entries=[])=>({engine:"hanlp-portable-1.8.6",
  rows:entries.flatMap(([word,label])=>positions(s,word).map(start=>[start,start+Array.from(word).length,label])),
  tokens:Array.from(s,w=>[w,"n"]),keywords:["原告","被告","借款","本院","还款"]});
const local=hints(text,[["张某1","PERSON"],["赵某2","PERSON"],["向本院","PERSON"],["本院","ORGANIZATION"]]);
async function run(s,tasks,payload,options={}) {
  const {mode="hybrid",localNlp=local,previousResponse,autoRepair=false,retryAutoRepair=false}=options;
  const req={mode,text:s,tasks,revisionId:"v1",requestId:"demo",autoRepair:autoRepair||retryAutoRepair};
  const output=await annotate(req,mode==="local"?null:config,{
    mode,previousResponse,localNlp,useCache:false,autoRepair,retryAutoRepair,
    providerCall:async(c,t,ts,ctx)=>{
      assert.notEqual(mode,"local");
      const body=typeof payload==="function"?payload(t,ts,ctx):payload;
      return {log:{},payload:structuredClone(body)};
    },
  });
  validateResponse(req,output);
  return output;
}
const items=(v,t)=>v.layers[t].result.items;

test("model numbered entity echoes require multiple grounded sentences without candidate IDs",()=>{
  const s="周某1到场。刘某2发言。";
  const rows=[[0,"周某1","PERSON",0,0],[1,"刘某2","PERSON",1,0]];
  const check=(r,h)=>groundEntities(r,s,sourceSentences(s),h);
  assert.deepEqual(check(rows).raw.map(r=>r.itemText),["周某1","刘某2"]);
  assert.equal(check([rows[0],[1,"刘某2","PERSON",0,0]]).raw.length,2);
  assert.ok(check([rows[0],[1,"周某1","PERSON",0,0]]).error);
  assert.ok(check(rows,[{row:["刘某2","PERSON",1,0]}]).error);
  assert.equal(normalizePos("星桥律师事务所","ORGANIZATION"),"PROPN");
  assert.equal(normalizePos("员工","ORGANIZATION"),"ORGANIZATION");
});

test("numbering gaps require an exhaustive set of repeated numbered names",()=>{
  const s="陈某1和陈某1再次见到陈某1。";
  const check=ns=>groundEntities(ns.map(n=>["陈某1","PERSON",0,n]),s,sourceSentences(s));
  assert.deepEqual(check([0,2,3]).raw.map(r=>r.occurrence),[0,1,2]);
  assert.equal(check([0,3]).error,"invalidOccurrence");
});

test("model-only suppresses unchanged edits and respects a fresh explicit retry budget",async()=>{
  const s="甲方口头确认。";
  const options={mode:"model",localNlp:null};
  const errors=[{itemText:"口头",label:"TYPO",suggestion:"口 头",explanation:"测试",occurrence:0}];
  const first=await run(s,["errors","ner"],{errors,ner:[["虚构","PERSON",0,0]]},options);
  assert.equal(first.status,"partialFailure");
  assert.equal(first.execution.ignoredNoOpEdits,1);
  assert.equal(items(first,"errors").length,0);
  let calls=0;
  const next=await run(s,["errors","ner"],()=>++calls===1?{ner:[["虚构","PERSON",0,0]]}:{ner:[]},
    {...options,previousResponse:first,retryAutoRepair:true});
  assert.equal(next.execution.repairCalls,1);
  assert.equal(next.status,"success");
  assert.deepEqual(next.layers.errors,first.layers.errors);
});
const keys=(v,t)=>items(v,t).map(r=>[r.itemText,r.label,r.spans[0].start]);

test("court aliases, residence boundaries and deictic role names use the same source checks",async()=>{
  const s="原告：江某。被告：胡某。被告住浙江省杭州市西湖区。经审理查明，江某向本院提交借条。";
  const localNlp=hints(s,[["本院","ORGANIZATION"],["向本院","PERSON"],["杭州市","LOCATION"],["西湖区","LOCATION"]]);
  const a=await run(s,["ner"],null,{mode:"local",localNlp});
  const b=await run(s,["ner"],{ner:[["江某","PERSON",0,0],["浙江省杭州市西湖区","LOCATION",2,0]]},{localNlp});
  assert.deepEqual(keys(a,"ner"),keys(b,"ner"));
  assert.deepEqual(items(a,"ner").map(r=>r.itemText),["江某","胡某","浙江省杭州市西湖区","江某","借条"]);
});

test("unknown label with an independent matching local anchor keeps valid model entities and costs no repair",async()=>{
  const payload={ner:[["张某1","PERSON",0,0],["赵某2","UNSUPPORTED",1,0]]};
  const out=await run(text,["ner"],payload,{autoRepair:true});
  assert.equal(out.execution.restoredEntityLabels,1);
  assert.equal(out.execution.repairCalls,0);
  assert.equal(items(out,"ner").filter(x=>x.itemText==="赵某2").length,2);
  assert.ok(!items(out,"ner").some(x=>/本院/u.test(x.itemText)));
  const model=await run(text,["ner"],payload,{mode:"model",localNlp:null});
  assert.equal(model.status,"failed");
  const fake=await run(text,["ner"],{ner:[["本院","UNSUPPORTED",2,0]]});
  assert.equal(fake.status,"failed");
  for (const row of [["赵某2","UNSUPPORTED",0,0],["本院","UNSUPPORTED",2,0],["虚构","PERSON",1,0]]){
    const bad=await run(text,["ner"],{ner:[payload.ner[0],row]});
    assert.equal(bad.status,"failed");
    assert.equal(bad.entityReview.rows[0].itemText,"张某1");
  }
});

test("a full organization name outside court records needs exact independent evidence at this mention",async()=>{
  const s="李青在北京大学工作。北京大学举办讲座。";
  const payload={ner:[["李青","PERSON",0,0],["北京大学","UNKNOWN",1,0]]};
  const localNlp=hints(s,[["北京大学","ORGANIZATION"]]);
  const good=await run(s,["ner"],payload,{localNlp});
  assert.equal(good.execution.restoredEntityLabels,1);
  assert.ok(items(good,"ner").some(r=>r.label==="ORGANIZATION" && r.spans[0].start===10));
  localNlp.rows.pop();
  const bad=await run(s,["ner"],payload,{localNlp});
  assert.equal(bad.status,"failed");
});

test("an unavailable record block needs its own precise local evidence and retains the other block's unique model row",async()=>{
  const s="原告：张某。被告：李某。经审理查明，原告在杭州提交证据。"+"已经核对。".repeat(130)+"被告收到借条。";
  const payload=(fragment,ts,{sentences})=>{
    if(fragment.includes("收到借条"))throw Object.assign(Error(),{code:"providerUnavailable"});
    return {ner:fragment.includes("杭州")?[["杭州","LOCATION",sentences.findIndex(x=>x.includes("杭州")),0]]:[]};
  };
  const bad=await run(s,["ner"],payload,{localNlp:hints(s,[["张某","PERSON"]])});
  assert.equal(bad.status,"failed");
  const located=s.replace("被告收到借条","李某收到借条");
  const good=await run(located,["ner"],payload,{localNlp:hints(located,[["李某","PERSON"]])});
  assert.equal(good.execution.restoredEntityBlocks,1);
  assert.ok(items(good,"ner").some(r=>r.itemText==="杭州"));
  assert.equal(items(good,"ner").filter(r=>r.itemText==="李某").length,2);
});

test("explicit hybrid retry has one fresh opt-in repair and never changes a retained result",async()=>{
  const first=await run(text,["ner","paragraphs"],{ner:[["虚构","PERSON",0,0]]});
  assert.equal(first.status,"partialFailure");
  let calls=0;
  const result=await run(text,["ner","paragraphs"],(_,tasks)=>{
    assert.deepEqual(tasks,["ner"]);
    return ++calls===1?{ner:[["虚构","PERSON",0,0]]}:{ner:[["张某1","PERSON",0,0]]};
  },{previousResponse:first,retryAutoRepair:true});
  assert.equal(result.status,"success");
  assert.equal(calls,2);
  assert.equal(result.execution.repairCalls,1);
  assert.deepEqual(first.layers.paragraphs,result.layers.paragraphs);
  const optedOut=await run(text,["ner","paragraphs"],{ner:[["虚构","PERSON",0,0]]},{previousResponse:first});
  assert.equal(optedOut.execution.networkCalls,1);
  assert.equal(optedOut.status,"partialFailure");
});

test("aligned POS keeps the exact segmentation dependency, semantic spans cover the source and useful keywords survive",async()=>{
  const tasks=["pos","keywords","semantic","paragraphs"];
  const a=await run(text,tasks,null,{mode:"local"});
  const b=await run(text,tasks,(_,ts,ctx)=>({
    tokens:Array.from(text,w=>[w,"NOUN"]),keywords:["原告","还款","借款","诉讼请求"],
    semanticLabels:ctx.semanticSegments.map(()=>"EXPLANATION"),
  }));
  assert.equal(b.status,"success");
  assert.deepEqual(keys(a,"segmentation"),keys(b,"segmentation"));
  assert.deepEqual(keys(a,"paragraphs"),keys(b,"paragraphs"));
  assert.ok(items(b,"pos").some(r=>r.itemText==="张某1"&&r.label==="PROPN"));
  assert.ok(items(b,"keywords").some(r=>r.itemText==="借款"));
  assert.ok(!items(b,"keywords").some(r=>r.itemText==="原告"));
  assert.ok(items(b,"pos").every((r,i)=>r.tokenItemId===items(b,"segmentation")[i].itemId));
  assert.deepEqual(items(a,"semantic").map(x=>x.spans),items(b,"semantic").map(x=>x.spans));
});

test("equivalent punctuation suggestions use the shortest supported span without overwriting disagreements",()=>{
  const short={itemText:"，，",label:"PUNCTUATION",suggestion:"，",spans:[{start:3,end:5}]};
  const other={...short,itemText:"好，，",suggestion:"好，",spans:[{start:2,end:5}]};
  assert.deepEqual(alignCorrections([short],[other]),[short]);
  const different={...other,suggestion:"好。"};
  assert.deepEqual(alignCorrections([short],[different]),[different]);
});

test("a mixed discourse unit retains distinct functions, joining only adjacent matching labels",()=>{
  const s="😀原告请求还款。本院支持。";
  const row=(label,start,end)=>({label,spans:[{start,end}]});
  const result=recordSemantics(s,[row("OTHER",0,13)],
    [row("TOPIC",0,3),row("TOPIC",3,8),row("CONCLUSION",8,13)]);
  assert.deepEqual(result.map(r=>[r.label,r.itemText]),[["TOPIC","😀原告请求还款。"],["CONCLUSION","本院支持。"]]);
});

test("non-response identifies only explicit defendants, never hypothetical or mismatched participants",()=>{
  const intro="原告：张某。被告：陈某。被告：赵某。本院认为，证据属实。";
  const s=intro+"被告陈某、赵某均未作书面答辩。";
  const check=judgmentReconciler(s,"hybrid");
  const events=check("events",[]).filter(x=>x.label==="未作书面答辩");
  assert.equal(events.length,1);
  const [event]=events;
  assert.deepEqual(event.roles.subject.map(x=>x.itemText),["陈某","赵某"]);
  const single=judgmentReconciler(intro+"被告陈某未作答辩。","local");
  assert.equal(single("ner",[]).at(-1).itemText,"陈某");
  assert.equal(single("relations",[]).at(-1).subject.itemText,"陈某");
  assert.equal(single("events",[]).at(-1).roles.subject[0].itemText,"陈某");
  assert.ok(!check.cacheable("events",[{...event,roles:{subject:[{itemText:"张某",spans:[{start:3,end:5}]}]}}]));
  for(const suffix of ["如果陈某未作书面答辩。","张某未作书面答辩。","陈某未作书面答辩并不代表认可。","“陈某未作书面答辩。”"]) {
    assert.ok(!judgmentReconciler(intro+suffix,"local")("events",[]).some(r=>r.label==="未作书面答辩"));
  }
});
