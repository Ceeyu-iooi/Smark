import {test} from "node:test";
import assert from "node:assert/strict";
import {assist} from "./assistant.js";
import {attachmentFor} from "./chatReview.js";
import {readCompletion} from "./chatStream.js";
import {cacheUsage,buildRequest} from "./provider.js";

const layers = {segmentation:[{itemText:"开"},{itemText:"开"}],pos:[{tokenIndex:0,label:"VERB"},{tokenIndex:1,label:"NOUN"}]};
const input = {text:"开开",revisionId:"r",message:"核对词性",remoteConsent:true,layers,history:[]};
const review = async data=>assist(input,async()=>({payload:{reply:"核对完毕\n\x60\x60\x60smark\n"+JSON.stringify(data)+"\n\x60\x60\x60"}}));
const correction={index:1,word:"开",from:"NOUN",label:"VERB"};

test("only change the exact occurrence, fail closed on bad references",async()=>{
  const result=await review({task:"pos",changes:[correction],findings:[{index:1,note:"作谓语"}]});
  assert.equal(result.items[1].label,"VERB");
  assert.equal(result.findings[0].word,"开");
  assert.equal(layers.pos[1].label,"NOUN");
  for(const changes of [[correction,correction],[{...correction,word:"错"}],[{...correction,from:"ADJ"}],[{...correction,index:2}]]){
    const output=await review({task:"pos",changes});
    assert.deepEqual(output,{reply:"核对完毕",invalidReview:true});
  }
});
test("same text and tokens survive edits to other layers as a reusable prefix",()=>{
  const left=attachmentFor(input.text,{...layers,ner:[]});
  const right=attachmentFor(input.text,{ner:[{itemText:"开"}],...layers});
  assert.equal(left.slice(0,left.indexOf('"layers"')),right.slice(0,right.indexOf('"layers"')));
  assert.ok(left.length<JSON.stringify({...layers,ner:[]}).length);
  for(const id of ["deepseek","aliyun"]){
    const body=buildRequest({id,model:"test"},"开",["assistant"],{assistant:{messages:[],onDelta(){}}});
    assert.equal(body.stream,true);
    assert.equal(body.stream_options.include_usage,true);
  }
});

function fragmented(text){
  return new Response(new ReadableStream({start(controller){
    for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  }}),{headers:{"Content-Type":"text/event-stream; charset=utf-8"}});
}
test("read UTF-8 split across SSE frames, preserve usage and reject missing DONE",async()=>{
  const stream=': ping\r\n\r\ndata: {"choices":[{"delta":{"reasoning_content":"查看"}}]}\r\n\r\n'+
    'data: {"choices":[{"delta":{"content":"🌱"},"finish_reason":"stop"}]}\n\n'+
    'data: {"choices":[],"usage":{"prompt_cache_hit_tokens":256}}\n\n';
  const sent=[];
  const output=await readCompletion(fragmented(stream+'data: [DONE]\n\n'),(...args)=>sent.push(args));
  assert.deepEqual(sent,[["reasoning","查看"],["reply","🌱"]]);
  assert.equal(output.usage.prompt_cache_hit_tokens,256);
  await assert.rejects(readCompletion(fragmented(stream),()=>{}));
});

test("never trust a display surface supplied with a token index",async()=>{
  const output=await review({task:"pos",items:[{tokenIndex:0,label:"VERB"},{tokenIndex:1,itemText:"错",label:"VERB"}]});
  assert.equal(output.invalidReview,true);
  const clean=await review({task:"ner",items:[{itemText:"开",occurrence:1,label:"PERSON",roles:{subject:"开"}}]});
  assert.deepEqual(clean.items,[{itemText:"开",occurrence:1,label:"PERSON"}]);
});

test("read-only evidence uses the attachment and never translates prose into a write",async()=>{
  const output=await assist(input,async()=>({payload:{reply:"请结合上下文再判断。"}}));
  assert.deepEqual(output.evidence,[{task:"pos",total:2,matches:0,labels:[["VERB",1],["NOUN",1]]}]);
  assert.equal(output.task,undefined);
});

test("a partial final receipt does not erase measured cache usage",async()=>{
  for(const cached of [0,1024]){
    const frames=[
      {choices:[{delta:{content:"收到"},finish_reason:"stop"}],usage:{
        prompt_tokens:2048,prompt_tokens_details:{cached_tokens:cached}}},
      {choices:[],usage:{completion_tokens:2,prompt_tokens_details:null,prompt_tokens:null}}
    ];
    const data=frames.map(row=>"data: "+JSON.stringify(row)+"\n\n").join("");
    const result=await readCompletion(fragmented(data+"data: [DONE]\n\n"),()=>{});
    assert.deepEqual(result.usage,{prompt_tokens:2048,completion_tokens:2,
      prompt_tokens_details:{cached_tokens:cached}});
  }
});

test("a correction at the first token retains the document evidence prefix",t=>{
  const text="林岚借书。".repeat(48);
  const segmentation=Array.from({length:192},(_,i)=>({itemText:["林岚","借","书","。"][i%4]}));
  const pos=segmentation.map((_,tokenIndex)=>({tokenIndex,label:["PROPN","VERB","NOUN","PUNCT"][tokenIndex%4]}));
  const evidence={
    paragraphs:[{itemText:text}],
    semantic:Array.from({length:48},(_,occurrence)=>({itemText:"林岚借书。",label:"TOPIC",occurrence})),
    ner:Array.from({length:48},(_,occurrence)=>({itemText:"林岚",label:"PERSON",occurrence}))
  };
  const updated=structuredClone(pos);
  updated[0].label="NOUN";
  // Replay the previous attachment order for the same two sets of labels.
  const prior=tags=>JSON.stringify({text,segmentation:segmentation.map((row,i)=>[i,row.itemText]),
    pos:tags.map(row=>[row.tokenIndex,row.label]),layers:evidence});
  const current=tags=>attachmentFor(text,{segmentation,pos:tags,...evidence});
  const common=serialize=>{
    const left=Array.from(serialize(pos)),right=Array.from(serialize(updated));
    return left.findIndex((point,i)=>point!==right[i]);
  };
  t.diagnostic("Common attachment prefix in code points: "+common(prior)+" -> "+common(current));
  assert.ok(common(current)>common(prior)*2);
  assert.ok(common(current)>current(pos).indexOf('"pos":'));
  assert.equal(current(pos),attachmentFor(text,{...evidence,pos,segmentation}));
});

test("export and graph commands are snapshot reads without a provider",async()=>{
  let calls=0;
  const local=(message,rows=layers)=>assist({...input,message,localOnly:true,remoteConsent:false,layers:rows},
    async()=>{calls++;throw Error("unexpected model call");});
  const answer=await local("导出词性 JSON",{...layers,ner:[]});
  assert.deepEqual(answer.view,{kind:"file",revisionId:"r",layers});
  assert.equal(answer.local,true);
  const events=[{itemText:"开",roles:{subject:[{itemText:"星桥"}]}}];
  assert.deepEqual((await local("帮我画一下事件关系图",{events})).view,{kind:"graph",events,relations:[]});
  await assert.rejects(local("导出标注 JSON 并写诗"));
  await assert.rejects(local("查看事件关系图",{events:[{roles:{subject:"错误格式"}}]}));
  assert.equal(calls,0);
});

test("semantic views use bounded Unicode excerpts, never provider markup or private diagnostics",async()=>{
  const semantic=[{itemText:"🌿".repeat(182),label:"TOPIC"}];
  const result=await assist({...input,layers:{semantic},message:"概括主题"},async()=>({
    payload:{reply:"一句话",view:{kind:"link"}},log:{promptTokens:12,completionTokens:3,id:"private"}
  }));
  assert.equal(result.view.kind,"meaning");
  assert.equal(result.view.groups[0].rows[0].itemText,"🌿".repeat(180)+"…");
  assert.deepEqual(result.usage,{input:12,output:3,cached:null});
});

test("independent changes are grouped, invalid layers cannot become writes", async()=>{
  const result=await review({reviews:[
    {task:"pos",findings:[{index:47}],changes:[correction]},
    {task:"ner",changes:[{add:{itemText:"开",label:"PERSON",occurrence:1}}]},
    {task:"keywords",items:[{itemText:"虚构"}]}
  ]});
  assert.equal(result.items[1].label,"VERB");
  assert.deepEqual(result.additional,[{task:"ner",items:[{itemText:"开",label:"PERSON",occurrence:1}]}]);
  assert.deepEqual(result.rejected,["keywords"]);
  for(const tasks of [["pos","pos"],["segmentation","pos"]]){
    assert.ok((await review({reviews:tasks.map(task=>({task,changes:[correction]}))})).invalidReview);
  }
});

test("explicit entity occurrences disambiguate identical words without counting rows",async()=>{
  const ner=[0,1].map(occurrence=>({itemText:"开",occurrence,label:"PERSON"}));
  const run=change=>assist({...input,layers:{ner}},async()=>({payload:{
    reply:"核查完毕\n\x60\x60\x60 smark\n"+JSON.stringify({task:"ner",changes:[change]})+"\n\x60\x60\x60\n请核对。"}}));
  const edit={word:"开",from:"PERSON",occurrence:1,label:"LOCATION"};
  const result=await run(edit);
  assert.deepEqual(result.items,[ner[0],{...ner[1],label:"LOCATION"}]);
  assert.ok((await run({...edit,index:0})).invalidReview);
  assert.ok((await run({...edit,occurrence:4})).invalidReview);
});

test("complete reasoning beyond display limit still delivers final content",async()=>{
  const frames=[{choices:[{delta:{reasoning_content:"长".repeat(18000)}}]},
    {choices:[{delta:{content:"已核对"},finish_reason:"stop"}]}];
  const sent=[];
  const response=new Response(frames.map(f=>"data: "+JSON.stringify(f)+"\n\n").join("")+"data: [DONE]\n\n",
    {headers:{"Content-Type":"text/event-stream"}});
  await readCompletion(response,(key,text)=>sent.push([key,text.length]));
  assert.deepEqual(sent,[["reasoning",16000],["reply",3]]);
});

test("provider partition, zero, absent and contradictory receipts remain distinct",()=>{
  const usage={prompt_cache_hit_tokens:2048,prompt_cache_miss_tokens:20,prompt_tokens_details:{cached_tokens:0}};
  assert.equal(cacheUsage(usage,2068).cachedTokens,2048);
  assert.equal(cacheUsage(usage,3000).cache,"unknown");
  assert.equal(cacheUsage({},2000).cachedTokens,null);
  assert.equal(cacheUsage({cached_tokens:0,prompt_cache_miss_tokens:12},2000).cacheEvidence,"conflict");
  assert.equal(cacheUsage({prompt_tokens_details:{cached_tokens:1988},prompt_cache_miss_tokens:12},2000).cachedTokens,1988);
  assert.equal(cacheUsage({cached_tokens:0},2000).cache,"miss");
  assert.equal(cacheUsage({prompt_cache_miss_tokens:12},2000).cachedTokens,1988);
});

test("existing semantic tags are a local view, interpretation still needs consent",async()=>{
  const question={...input,remoteConsent:false,layers:{semantic:[{itemText:"开开",label:"TOPIC"}]}};
  const local=await assist({...question,message:"查看语义标注"});
  assert.ok(local.local);
  assert.equal(local.view.groups[0].key,"semantic");
  await assert.rejects(assist({...question,message:"查看语义标注并解释主旨"}));
});
test("a first entity relabel preserves the complete mention dictionary",()=>{
  const ner=[0,1].map(occurrence=>({itemText:"开",label:"LOCATION",occurrence}));
  const before=attachmentFor(input.text,{ner});
  const after=attachmentFor(input.text,{ner:[{...ner[0],label:"PERSON"},ner[1]]});
  const start=before.indexOf('"nerLabels"');
  assert.ok(start>before.indexOf('"ner"') && before.slice(0,start)===after.slice(0,start));
});
