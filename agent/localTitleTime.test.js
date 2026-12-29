import {spawnSync} from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";
import {positions, validateResponse} from "./contract.js";
import {excludeLocalTitleTimes} from "./localTitleTime.js";

function run(text, evidence=[]){
  const rows=evidence.map(([word,i,label])=>{
    const start=positions(text,word)[i];
    return [start,start+Array.from(word).length,label];
  });
  const request={requestId:"title-entity",revisionId:"1",text,tasks:["ner"],mode:"local"};
  const p=spawnSync(process.execPath,["agent/bridge.mjs"],{encoding:"utf8",env:{...process.env,SEMANOTE_UIE_HINTS:"0"},input:JSON.stringify({
    action:"annotate",remoteConsent:false,request,localNlp:{engine:"hanlp-portable-1.8.6",rows}})});
  assert.equal(p.status,0,p.stderr);
  const out=JSON.parse(p.stdout);
  validateResponse(request,out);
  assert.equal(out.execution.networkCalls,0);
  assert.equal(out.layers.ner.status,"success");
  return out.layers.ner.result.items.map(x=>[x.itemText,x.label,x.spans[0].start]);
}

test("local title boundary holds across HanLP and date-rule additions, retaining the same time in body text",()=>{
  const text="📚复刻《2036年7月17日去桂林》，而展期改为2036年7月17日。";
  assert.deepEqual(run(text,[["桂林",0,"LOCATION"]]),[
    ["《2036年7月17日去桂林》","WORK",positions(text,"《")[0]],
    ["桂林","LOCATION",positions(text,"桂林")[0]],
    ["2036年7月17日","TIME",positions(text,"2036年7月17日")[1]],
  ]);
});

test("only a naming cue can make an ordinary quote a candidate title",()=>{
  const text="🧑🏾‍🎨片名是“上午六点”。放映员说：“暂停日期为2038年8月19日。”";
  assert.deepEqual(run(text), [["2038年8月19日","TIME",positions(text,"2038年8月19日")[0]]]);
});

test("unfinished named title stops at physical line break; speech and ambiguous tail stay valid",()=>{
  const text="书名为《写于黎明\r\n班长说：“复工定于2040年8月28日\n风格像《序章，但到期定于2041年2月15日";
  assert.deepEqual(run(text,[["黎明",0,"TIME"]]),[
    ["2040年8月28日","TIME",positions(text,"2040年8月28日")[0]],
    ["2041年2月15日","TIME",positions(text,"2041年2月15日")[0]],
  ]);
});

test("partial overlaps and non-TIME spans never get removed by the title filter",()=>{
  const text="𠮷看〈郑州周末〉；时间是周末。";
  const item=(surface,label,i=0)=>{const start=positions(text,surface)[i];return {label,spans:[{start,end:start+Array.from(surface).length}]};};
  const label=item("郑州","LOCATION"), nearby=item("周末","TIME",1), partial=item("周末〉","TIME");
  assert.deepEqual(excludeLocalTitleTimes(text,[label,item("周末","TIME"),nearby,partial]),[label,nearby,partial]);
});
