import test from "node:test";
import assert from "node:assert/strict";
import {annotate} from "./agent.js";
import {buildRequest} from "./provider.js";
import {validateResponse} from "./contract.js";

const config={id:"fixture",model:"fixture",apiKey:"fixture",baseUrl:"https://example.org/v1",timeoutSeconds:10};
const words=[["林晴","nr"],["记录","v"],["气温","n"],["。","w"]];
const tags=["PROPN","VERB","NOUN","PUNCT"];
const tokens=words.map(([word],i)=>[word,tags[i]]);
const text=words.map(([word])=>word).join("");
const caseWords=[["原告","n"],["李青","nr"],["诉称","v"],["。","w"],["本院","n"],["认为","v"],["。","w"]];
const caseText=caseWords.map(([w])=>w).join("");
const caseLocal=()=>({...local,tokens:caseWords,keywords:["原告"],rows:[]});
const caseReq=(...args)=>({...input(...args),text:caseText});
const input=(mode="hybrid",tasks=["pos","keywords","ner","intent"])=>({text,mode,tasks,
  requestId:"lexical-routing",revisionId:"fixture-r1"});
const local={engine:"hanlp-portable-1.8.6",stages:{tokens:"ready",keywords:"ready",rows:"ready"},
  tokens:words,keywords:["气温"],rows:[]};

async function run(request,evidence=local,extra={}) {
  const sent=[],progress=[];
  const out=await annotate(request,request.mode==="local"?null:config,{
    mode:request.mode,useCache:false,localNlp:evidence,
    onProgress:event=>progress.push(event),
    providerCall:async(c,t,tasks,ctx)=>{
      const body=buildRequest(c,t,tasks,ctx);
      sent.push({tasks:[...tasks],body,prior:progress.filter(p=>p.layer).map(p=>p.taskType)});
      const payload={};
      if(tasks.some(t=>t==="pos" || t==="segmentation"))payload.tokens=tokens;
      if(tasks.includes("keywords"))payload.keywords=[t===caseText?"诉称":"记录"];
      if(tasks.includes("ner"))payload.ner=[[t===caseText?"李青":"林晴","PERSON",0]];
      if(tasks.includes("intent"))payload.intentLabels=ctx.sentences.map(()=>"INFORM");
      if(tasks.includes("errors"))payload.errors=[];
      return {payload,log:{}};
    },...extra});
  validateResponse(request,out);
  return {out,sent};
}

test("fresh explicit hybrid job consumes one independently validated grounded token pair, leaving real model-only evidence and keyword rankings available",async()=>{
  const req=caseReq(),r=await run(req,caseLocal());
  assert.equal(r.out.status,"success");
  assert.deepEqual(r.sent.map(c=>c.tasks),[["keywords","ner","intent"]]);
  assert.deepEqual(r.sent[0].prior,["segmentation","pos"]);
  assert.deepEqual(r.out.execution.localFirstLayers,["segmentation","pos"]);
  assert.equal(r.out.execution.localFallbackLayers,undefined);
  assert.deepEqual(r.out.layers.keywords.result.items.map(r=>r.itemText).includes("诉称"),true);
  assert.deepEqual(r.out.layers.ner.result.items.map(r=>r.itemText).includes("李青"),true);
  const mirror=await run(caseReq("local",["pos"]),caseLocal());
  for(const task of ["segmentation","pos"]){
    const view=r=>r.layers[task].result.items.map(({itemText,label,spans})=>({itemText,label,spans}));
    assert.deepEqual(view(r.out),view(mirror.out));
    assert.equal(r.out.layers[task].attempts.length,1);
    assert.equal(r.out.layers[task].attempts[0].provider,"local");
    assert.equal(r.out.layers[task].attempts[0].providerRequestId,null);
  }
  assert.equal(r.out.layers.segmentation.selectionReason,"dependency");
  assert.equal(r.out.layers.pos.result.dependencyResultId,r.out.layers.segmentation.result.resultId);
  // No duplicate retained segmentation is sent as context for the other layers.
  assert.equal(r.sent[0].body.messages[1].content.includes('"segmentation":'),false);
});

test("incomplete, unknown, grapheme-splitting, legacy or unready pairs retain the original route atomically",async()=>{
  for(const [req,evidence] of [
    [caseReq(),{...caseLocal(),tokens:caseWords.slice(1)}],
    [caseReq(),{...caseLocal(),tokens:[...caseWords.slice(0,-2),["认","x"],["为","x"],["。","w"]]}],
    [{...caseReq(),text:caseText+"e\u0301。"}, {...caseLocal(),tokens:[...caseWords,["e","n"],["\u0301","n"],["。","w"]]}],
    [caseReq(),{...caseLocal(),stages:undefined}],
    [caseReq(),{...caseLocal(),stages:{tokens:"unavailable",rows:"ready",keywords:"ready"}}],
  ]){
    const {out,sent}=await run(req,evidence);
    assert.deepEqual(sent[0].tasks,["segmentation","keywords","pos","ner","intent"]);
    assert.equal(out.execution.localFirstLayers,undefined);
  }
});

test("model mode, local mode and focused hybrid lexical pack retain their own route",async()=>{
  const full=["segmentation","keywords","pos","ner","intent"];
  for(const [mode,selected,want] of [["model",full,full],["local",full,null],["hybrid",["pos","keywords"],["segmentation","keywords","pos"]]]){
    const {out,sent}=await run(input(mode,selected));
    assert.equal(out.execution.localFirstLayers,undefined);
    assert.deepEqual(sent.map(c=>c.tasks),want?[want]:[]);
  }
});

test("hybrid retries preserve local-first identity and never repeat its attempts",async()=>{
  const req=caseReq();
  const first=await run(req,caseLocal(),{providerCall:async()=>({payload:{keywords:["诉称"],ner:[["李青","UNKNOWN",0]],intentLabels:["INFORM","INFORM"]},log:{}})});
  assert.equal(first.out.layers.ner.status,"failed");
  const next=await run(req,caseLocal(),{previousResponse:first.out});
  assert.deepEqual(next.sent[0].tasks,["ner"]);
  for(const task of ["segmentation","pos","keywords","intent"])
    assert.deepEqual(next.out.layers[task],first.out.layers[task]);
  assert.equal(next.out.execution.localFirstLayers,undefined);
});

test("ordinary prose keeps the model's better first-pass POS but skips a standalone lexical re-query only if both remote halves failed",async()=>{
  const req={...input(),autoRepair:true}, ambiguous={...local,tokens:[["林晴","nr"],["记录","vn"],...words.slice(2)]};
  const healthy=await run(req,ambiguous,{autoRepair:true});
  assert.equal(healthy.out.layers.pos.result.items[1].label,"VERB"); // local vn would give NOUN
  assert.ok(healthy.sent[0].tasks.includes("pos"));
  let calls=0;
  const broken=await run(req,local,{autoRepair:true,providerCall:async(c,t,tasks)=>{
    calls++;return {payload:{keywords:["气温"],ner:[],intentLabels:["INFORM"]},log:{}};
  }});
  assert.equal(calls,1);
  assert.equal(broken.out.execution.skippedLexicalRepair,true);
  assert.equal(broken.out.layers.pos.attempts.at(-1).provider,"local");
  assert.equal(broken.out.status,"success");
});
