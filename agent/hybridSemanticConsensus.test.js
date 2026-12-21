import {after,test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,readdir,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
const dir=await mkdtemp(join(tmpdir(),"hybrid-sem-consensus-"));
process.env.SEMANOTE_RUNTIME_ROOT=dir;
after(()=>rm(dir,{recursive:true,force:true}));
const {annotate}=await import("./agent.js");
const {validateResponse}=await import("./contract.js");
const {semanticSource}=await import("./grounding.js");
const cfg={id:"offline",model:"fixture",apiKey:"unused",baseUrl:"https://example.invalid",timeoutSeconds:10};
const text="定义：记录仪用于测量。结论：每台仪器要校准。";
const labels=semanticSource(text).segments.map((_,i)=>i===0?"TOPIC":"EXPLANATION");
const disagreement={semantic:["CONCLUSION",...labels.slice(1)],semanticLabels:labels};
const invalid={semantic:["NOT_A_LABEL",...labels.slice(1)],semanticLabels:labels};
async function run(payload,{text:source=text,useCache=false,repair,observed=[]}={}){
  const request={text:source,requestId:"fixture",revisionId:"r",mode:"hybrid",tasks:["semantic","paragraphs","keywords"]};
  const result=await annotate(request,cfg,{mode:"hybrid",useCache,autoRepair:!!repair,providerCall:async(_,__,tasks)=>{
    observed.push(tasks);return {payload:{keywords:["校准"],...(repair && observed.length===2?repair:payload)},log:{}};
  }});
  validateResponse(request,result);assert.equal(result.layers.paragraphs.status,"success");return result;
}
test("hybrid reports contradictory semantic evidence instead of quietly falling back",async()=>{
  const only=await run({semanticLabels:labels});
  assert.equal(only.layers.semantic.status,"success");
  const same=await run({semantic:labels,semanticLabels:labels.map(x=>x==="TOPIC"?"主题":"说明")});
  assert.deepEqual(same.layers.semantic.result.items.map(i=>[i.label,i.spans]),only.layers.semantic.result.items.map(i=>[i.label,i.spans]));
  for(const p of [disagreement,invalid]){
    const r=await run(p);
    assert.equal(r.layers.semantic.error.code,"conflictingSemanticFields");
    assert.equal(r.layers.semantic.result,null);
    assert.ok(!r.execution.localFallbackLayers?.includes("semantic"));
  }
  const absent=await run({semantic:[],semanticLabels:[]});
  assert.equal(absent.layers.semantic.status,"success");
  assert.ok(absent.execution.localFallbackLayers.includes("semantic"));
});
test("existing automatic repair can correct the disagreement but empty repair cannot mask it",async()=>{
  for(const [repair,correct] of [[{},false],[{semantic:[],semanticLabels:[]},false],[{semanticLabels:labels},true]]){
    const observed=[],r=await run(disagreement,{repair,observed});
    assert.deepEqual(observed.map(x=>[...x].sort()),[["keywords","semantic"],["semantic"]]);
    assert.equal(r.layers.semantic.status,correct?"success":"failed");
    if(!correct)assert.equal(r.layers.semantic.error.code,"conflictingSemanticFields");
  }
});
test("legacy hybrid semantic cache is revalidated without redoing other layers",async()=>{
  const source="仪器校准。",observed=[];
  const opts={text:source,useCache:true,observed};
  assert.equal((await run({semanticLabels:["TOPIC"]},opts)).layers.semantic.status,"success");
  const cache=join(dir,"annotation-cache");
  for(const f of await readdir(cache)){
    const file=join(cache,f), json=JSON.parse(await readFile(file,"utf8"));
    if(json.semantic){delete json.hybridSemanticConsensusVersion; await writeFile(file,JSON.stringify(json));}
  }
  const bad={semantic:["DEFINITION"],semanticLabels:["TOPIC"]};
  assert.equal((await run(bad,opts)).layers.semantic.error.code,"conflictingSemanticFields");
  assert.equal((await run({semanticLabels:["TOPIC"]},opts)).layers.semantic.status,"success");
  assert.equal((await run({},opts)).layers.semantic.status,"success");
  assert.deepEqual(observed.map(x=>[...x].sort()),[["keywords","semantic"],["semantic"],["semantic"]]);
});
test("a missing earlier block does not obscure a later explicit semantic conflict",async()=>{
  const first="主题：库存检查本周涉及入库记录、货架数量和出入登记，须逐条查验。", second="结论：只认归档记录。";
  const request={text:first+second,requestId:"multi",revisionId:"r",mode:"hybrid",tasks:["semantic","paragraphs"]};
  const observed=[];
  // Existing token cap splits at the sentence boundary.
  const result=await annotate(request,{...cfg,maxOutputTokens:1024},{mode:"hybrid",useCache:false,concurrency:1,providerCall:async(_,part)=>{
    observed.push(part);
    if(part===first)return {payload:{},log:{}};
    const keys=semanticSource(part).segments.map(()=>"EXPLANATION");
    return {payload:{semantic:keys,semanticLabels:keys.map(()=>"CONCLUSION")},log:{}};
  }});
  validateResponse(request,result);
  assert.deepEqual(observed,[first,second]);
  assert.equal(result.layers.semantic.error.code,"conflictingSemanticFields");
  assert.equal(result.layers.paragraphs.status,"success");
});
