import assert from "node:assert/strict";
import test from "node:test";
import {spawnSync} from "node:child_process";
import {buildMentions} from "./hybrid.js";
import {validateResponse} from "./contract.js";

test("pure local keeps dense sentence tails without widening the model's 40-hint prompt", () => {
  const line = "🌻" + "杭州、".repeat(44) + "青岛。", text = line.repeat(2);
  const segmentLength = Array.from(line).length;
  const expected = [0,segmentLength].flatMap(base => Array.from({length:45}, (_,i) =>
    [base+1+i*3,base+3+i*3,"LOCATION"]));
  const rows = expected.filter((_,i)=> i!==44 && i!==89);
  const remoteDictionary = {engine:"hanlp-portable-1.8.6", rows,
    uie:{state:"ready",rows:[expected[44],expected[89],[segmentLength,segmentLength+text.length,"LOCATION"]]}};
  const request = {requestId:"dense-local", revisionId:"1", text, tasks:["ner"],mode:"local"};
  const result = spawnSync(process.execPath, ["agent/bridge.mjs"], {encoding:"utf8",env:{...process.env,SEMANOTE_UIE_HINTS:"0"},
    input:JSON.stringify({action:"annotate",remoteConsent:false,request,localNlp:remoteDictionary})});
  assert.equal(result.status,0,result.stderr);
  const v=JSON.parse(result.stdout);
  validateResponse(request,v);
  assert.equal(v.execution.networkCalls,0);
  assert.equal(v.layers.ner.status,"success");
  const actual = v.layers.ner.result.items.map(x=>[x.spans[0].start,x.spans[0].end,x.label]);
  assert.deepEqual(actual.sort((a,b)=>a[0]-b[0]), expected);
  for(const start of [0,segmentLength]){
    const hints=buildMentions({text:line,starts:[start]},[{itemText:line,occurrence:0}],remoteDictionary);
    assert.equal(hints.length,40);
    assert.deepEqual(hints.map(h=>h.row), Array.from({length:40},(_,i)=>["杭州","LOCATION",0,i]));
  }
});
