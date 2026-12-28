import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {validateUieHints,enrichUieHints,uieEndpoint} from "./uieHints.js";
import {annotate} from "./agent.js";
import {positions,validateResponse} from "./contract.js";

const text="📘明舟在8月17日06时20分签约，支付35美元。12月3日没有签约。";
const row=(surface,label="TIME",score=0.98,source=text)=>({
  start:positions(source,surface)[0],end:positions(source,surface)[0]+Array.from(surface).length,
  label,surface,score,
});
const date=row("8月17日06时20分"), amount=row("35美元","MONEY");
const raw={schema:1,rows:[date,amount]};

test("UIE requires exact code-point spans, appropriate time/currency cues and confidence",()=>{
  const noisy={schema:1,rows:[...raw.rows,date,
    {...date,start:date.start+1},row("签约"),row("3日没有签约"),
    row("08月17日"),row("35美元","MONEY",0.1),row("35美元","PERSON"),
    row("06时20分","TIME",1.2),{...amount,surface:"35元"}]};
  assert.deepEqual(validateUieHints(text,noisy),
    [[date.start,date.end,"TIME"],[amount.start,amount.end,"MONEY"]]);
  const partial="统一调整工作日17-19时。";
  assert.deepEqual(validateUieHints(partial,{schema:1,rows:[row("19时","TIME",0.98,partial)]}),[]);
  const negative="暂不使用19-17时、17-25时、27:05-19时；记录13.75美元、12,345美元。";
  for(const [candidate,kind] of [["19-17时","TIME"],["17-25时","TIME"],["05-19时","TIME"],["75美元","MONEY"],["345美元","MONEY"]])
    assert.deepEqual(validateUieHints(negative,{schema:1,rows:[row(candidate,kind,0.98,negative)]}),[],candidate);
  assert.equal(validateUieHints(negative,{schema:1,rows:[row("13.75美元","MONEY",0.98,negative),row("12,345美元","MONEY",0.98,negative)]}).length,2);
});

test("bridge-side UIE is default-off, local-only, NER-only, and bounded",async()=>{
  const local={engine:"hanlp-portable-1.8.6",rows:[]};
  assert.equal(await enrichUieHints({tasks:["ner"],text},local,{enabled:false,fetcher:assert.fail}),local);
  assert.equal(await enrichUieHints({tasks:["events"],text},local,{enabled:true,fetcher:assert.fail}),local);
  assert.equal(await enrichUieHints({tasks:["ner"],text},local,{enabled:true,fetcher:assert.fail,previousResponse:{layers:{ner:{status:"success"}}}}),local);
  const skip=await enrichUieHints({tasks:["ner"],text:"汉".repeat(1281)},local,{enabled:true,fetcher:assert.fail});
  assert.equal(skip.uie.state,"skippedSize");
  const good=await enrichUieHints({tasks:["ner"],text},local,{enabled:true,fetcher:async(url,options)=>{
    assert.equal(url,uieEndpoint);assert.equal(options.redirect,"error");
    assert.deepEqual(JSON.parse(options.body),{text});return Response.json(raw);
  }});
  assert.equal(good.uie.state,"ready");
  const failed=await enrichUieHints({tasks:["ner"],text},local,{enabled:true,fetcher:async()=>{throw new Error("offline");}});
  assert.deepEqual(failed,{...local,uie:{state:"unavailable",rows:[]}});
  const tooLarge=await enrichUieHints({tasks:["ner"],text},local,{enabled:true,fetcher:async()=>new Response("A".repeat(16400))});
  assert.equal(tooLarge.uie.state,"unavailable");
});

test("original candidate IDs and successful event output are preserved; UIE cannot set a result",async()=>{
  const input={requestId:randomUUID(),revisionId:randomUUID(),text,tasks:["ner","events"]};
  const cfg={id:"fixture",model:"fake",apiKey:"fixture",baseUrl:"https://example.org/v1",timeoutSeconds:20,maxOutputTokens:4096};
  const local={engine:"hanlp-portable-1.8.6",rows:[]};
  const withUie={...local,uie:{state:"ready",rows:validateUieHints(text,raw)}};
  let base;
  await annotate(input,cfg,{useCache:false,localNlp:local,providerCall:async(_,__,___,context)=>{
    base=context.mentions;return {payload:{ner:[],events:[]},log:{}};
  }});
  const output=await annotate(input,cfg,{useCache:false,localNlp:withUie,providerCall:async(_,__,___,context)=>{
    assert.deepEqual(context.mentions.slice(0,base.length),base);
    assert.deepEqual(context.mentions.slice(base.length).map(x=>x[0]),["8月17日06时20分","35美元"]);
    return {payload:{events:[]},log:{}};
  }});
  assert.equal(output.layers.ner.status,"failed");
  assert.equal(output.layers.events.status,"success");
  assert.equal(output.layers.events.result.items.length,0);
  assert.equal(output.execution.localNlp.uie.offered,2);
  validateResponse(input,output);
});

test("长文在同一超时预算内按码点分窗，重叠候选只留一次", async()=>{
  const source="😀".repeat(446)+"35美元"+"甲".repeat(492)+"35美元";
  const signals=[];
  const result=await enrichUieHints({text:source,tasks:["ner"]},null,{enabled:true,fetcher:async(url,opts)=>{
    signals.push(opts.signal);
    const part=JSON.parse(opts.body).text;
    assert.ok(Array.from(part).length<=480);
    return Response.json({schema:1,rows:[row("35美元","MONEY",0.99,part)]});
  }});
  assert.equal(signals.length,3);
  assert.equal(new Set(signals).size,1);
  assert.deepEqual(result.uie.rows,[[446,450,"MONEY"],[942,946,"MONEY"]]);
});

test("窗口中途失败不使用残缺候选，也不影响 HanLP",async()=>{
  const local={engine:"hanlp-portable-1.8.6",rows:[[0,2,"PERSON"]]};
  let calls=0;
  const result=await enrichUieHints({text:text+"甲".repeat(1000),tasks:["ner"]},local,{enabled:true,
    fetcher:async()=>++calls===1?Response.json(raw):new Response(null,{status:503})});
  assert.equal(calls,2);
  assert.deepEqual(result,{...local,uie:{state:"unavailable",rows:[]}});
});

test("dual worker validates names and makes repeated organizations available to events",async()=>{
  const text="📘星海公司签约。星海公司付款。";
  const org={...row("星海公司","ORGANIZATION",0.98,text),engine:"uie-base"};
  const second={...org,start:8,end:12,engine:"hanlp2",score:null};
  const payload={schema:1,rows:[org,second,{...org,engine:"hanlp2"}, {...second,end:13},
    {...org,engine:"unknown",label:"LOCATION"},{...org,label:"PERSON"}]};
  const result=await enrichUieHints({tasks:["events"],text},null,{
    dual:true,enabled:true,fetcher:async()=>Response.json(payload),
  });
  assert.deepEqual(result.uie.rows,[[1,5,"ORGANIZATION"],[8,12,"ORGANIZATION"]]);
  const {buildMentions}=await import("./hybrid.js");
  const hints=buildMentions({text,starts:[0]},[{itemText:text,occurrence:0}],result);
  assert.deepEqual(hints.map(h=>h.row),[["星海公司","ORGANIZATION",0,0],["星海公司","ORGANIZATION",0,1]]);
});

test("dual sends one bounded document and preserves trailing organization offsets", async()=>{
  const text="📘".repeat(1276)+"星海公司";
  let calls=0;
  const result=await enrichUieHints({text,tasks:["ner"]},null,{enabled:true,dual:true,fetcher:async(_,opts)=>{
    calls++;
    assert.equal(JSON.parse(opts.body).text,text);
    return Response.json({schema:1,rows:[{...row("星海公司","ORGANIZATION",null,text),engine:"hanlp2"}]});
  }});
  assert.equal(calls,1);
  assert.deepEqual(result.uie.rows,[[1276,1280,"ORGANIZATION"]]);
});

test("local hints reject contradictory encodings and preserve the exact byte limit", async () => {
  const request = {text, mode:"local", tasks:["ner"]};
  const json = JSON.stringify(raw);
  for (const [encoding, bytes, state] of [
    ["identity",32768,"ready"], ["identity",32769,"unavailable"],
    ["gzip",32768,"unavailable"], ["identity, gzip",32768,"unavailable"],
  ]) {
    let asked;
    const fetcher = async (_, options) => {
      asked = options.headers["accept-encoding"];
      const body = json + " ".repeat(bytes - Buffer.byteLength(json));
      return new Response(body, {headers: {"content-encoding":encoding}});
    };
    const result = await enrichUieHints(request, {}, {enabled:true, dual:true, fetcher});
    assert.equal(asked, "identity");
    assert.equal(result.uie.state, state);
    assert.equal(result.uie.rows.length, state === "ready" ? 2 : 0);
  }
});
