// Opt-in, isolated checkout only: node tools/tests/local-first-pass-loopback.mjs (requires FREE port 8089).
// Real bridge and HTTP, scripted model responses, synthetic text only. No provider or weights.
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {strict as A} from "node:assert";
const text="🪴林澄寄信。", pos={start:1,end:3,label:"PERSON",surface:"林澄",engine:"hanlp2",score:null};
const cases=[["busy-first",[503,{schema:1,rows:[pos]}],"success"],["fault-with-survivor",[{schema:1,rows:[pos],incompleteHeads:["ORGANIZATION"]}],"success"],["failed-empty",[{schema:1,rows:[],incompleteHeads:["ORGANIZATION"]}],"failed"],["healthy-empty",[{schema:1,rows:[]}],"success"],["persistent-outage",[503,503],"failed"]];
let scripted,observed=0;
const server=createServer(async(req,res)=>{let raw="";for await(const c of req)raw+=c;A.equal(JSON.parse(raw).text,text);A.equal(req.headers["x-smark-local"],"ner-independent");
const item=scripted.shift();A.notEqual(item,undefined);observed++;
res.writeHead(item===503?503:200,{"content-type":"application/json"});res.end(JSON.stringify(item===503?{error:"busy"}:item));});
await new Promise((ok,err)=>server.once("error",err).listen(8089,"127.0.0.1",ok));
try{
 for(const [name,replies,want] of cases){
  scripted=[...replies];const n=observed,start=performance.now();
  const p=spawn(process.execPath,["agent/bridge.mjs"],{cwd:process.cwd(),env:{...process.env,SMARK_DUAL_NLP:"1",SMARK_UIE_HINTS:"1"},stdio:["pipe","pipe","inherit"]});let json="";p.stdout.setEncoding("utf8");p.stdout.on("data",v=>json+=v);
  p.stdin.end(JSON.stringify({action:"annotate",request:{requestId:name,revisionId:"r",mode:"local",text,tasks:["ner","paragraphs"]}}));
  const code=await new Promise(resolve=>p.once("exit",resolve));A.equal(code,0);const r=JSON.parse(json);
  A.equal(r.execution.networkCalls,0);A.equal(r.layers.ner.status,want);A.equal(r.layers.paragraphs.status,"success");A.equal(scripted.length,0);
  if(name==="fault-with-survivor"){A.equal(r.layers.ner.result.items[0].spans[0].start,1);A.deepEqual(r.execution.localNerCoverage,{state:"partial",incompleteHeads:["ORGANIZATION"]});}
  console.log(name,"calls=",observed-n,"ner=",r.layers.ner.status,"paragraphs=",r.layers.paragraphs.status,"remote=",r.execution.networkCalls,"ms=",Math.round(performance.now()-start));
 }
}finally{server.close();}
