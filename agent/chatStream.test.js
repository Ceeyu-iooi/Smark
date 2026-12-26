import {test} from "node:test";
import assert from "node:assert/strict";
import {assist} from "./assistant.js";
import {attachmentFor} from "./chatReview.js";
import {readCompletion} from "./chatStream.js";
import {buildRequest} from "./provider.js";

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
