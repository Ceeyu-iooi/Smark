import assert from "node:assert/strict";
import test,{after} from "node:test";
import {mkdtemp,readFile,readdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
const root=await mkdtemp(join(tmpdir(),"hybrid-quote-"));
process.env.SEMANOTE_RUNTIME_ROOT=root;
after(()=>rm(root,{recursive:true,force:true}));
const {annotate}=await import("./agent.js"), {validateResponse}=await import("./contract.js");
const actions=["relations","events"], cfg={id:"stub",baseUrl:"https://not-used.invalid",model:"none",apiKey:"unused",timeoutSeconds:10};
const a="晨汀队",b="丘杉队",verb="联络",right=a+verb+b,wrong=b+verb+a;
const plain="🪁赛场换了编号，"+right+"，"+wrong+"。";
const call=async(text,quote,{mode="hybrid",useCache=false,calls=[],action=verb,repairReply}={})=>{
  const req={mode,text,requestId:"quote-test",revisionId:"r",tasks:[...actions,"paragraphs"]};
  const resp=await annotate(req,cfg,{mode,useCache,autoRepair:!!repairReply,providerCall:async(_,__,tasks)=>{
    calls.push(tasks);if(repairReply && calls.length===2)return {payload:repairReply,log:{}};
    const row={itemText:quote,label:action,occurrence:0};
    return {payload:{relations:[{...row,subject:a,object:b}],events:[{...row,roles:{subject:[a],object:[b]}}]},log:{}};
  }});
  validateResponse(req,resp);
  assert.equal(resp.layers.paragraphs.status,"success");
  return resp.layers;
};
test("hybrid: opposed full clause cannot relocate next door; positive evidence keeps prior offsets",async()=>{
  for(const mode of ["hybrid","model"]){
    for(const quote of [wrong,wrong+"。"]){
      const l=await call(plain,quote,{mode});
      for(const task of actions){
        assert.equal(l[task].error.code,"conflictingQuoteRoles");
        assert.equal(l[task].result,null);
      }
    }
    const l=await call(plain,right,{mode});
    for(const t of actions){
      const i=l[t].result.items[0];
      assert.equal((i.subject??i.roles.subject[0]).spans[0].start,8);
      assert.equal((i.object??i.roles.object[0]).spans[0].start,13);
    }
  }
});
test("unrelated real local transfer never turns an explicit hybrid citation conflict into success",async()=>{
  const action="采访", opposite=b+action+a, text="赵嘉把手册交给李宁，"+a+action+b+"，"+opposite+"。",calls=[];
  const local=await call(text,opposite,{mode:"local",calls,action});
  for(const task of actions) assert.equal(local[task].result.items[0].label,"交给");
  assert.equal(calls.length,0);
  const hybrid=await call(text,opposite,{action});
  for(const task of actions) assert.equal(hybrid[task].error.code,"conflictingQuoteRoles");
});
test("only affected legacy entries revalidate; stamped cache and plain unaffected rows stay reusable",async()=>{
  const calls=[],opts={useCache:true,calls};
  await call(plain,right,opts);
  const dir=join(root,"annotation-cache");
  const name=(await readdir(dir)).find(p=>p.endsWith(".json")&&!p.endsWith(".model.json"));
  const path=join(dir,name), doc=JSON.parse(await readFile(path,"utf8"));
  assert.equal(doc.eventsHybridMirrorVersion,1);
  delete doc.eventsHybridMirrorVersion;await writeFile(path,JSON.stringify(doc));
  const partial=await call(plain,wrong,opts);
  assert.equal(partial.events.error.code,"conflictingQuoteRoles");assert.equal(partial.relations.status,"success");
  await call(plain,right,opts); await call(plain,wrong,opts);
  assert.deepEqual(calls.slice(1),[["events"],["events"]]);
  const simple=right+"。";
  await call(simple,right,opts);
  const other=(await readdir(dir)).find(p=>p.endsWith(".json")&&p!==name);
  const simplePath=join(dir,other), old=JSON.parse(await readFile(simplePath,"utf8"));
  for(const k of actions) delete old[k+"HybridMirrorVersion"];
  await writeFile(simplePath,JSON.stringify(old));
  const n=calls.length;await call(simple,right,opts); assert.equal(calls.length,n);
});

test("an empty repair cannot launder a conflict into local success, but corrected model roles can pass",async()=>{
  const action="采访", opposite=b+action+a, text="赵嘉把手册交给李宁，"+a+action+b+"，"+opposite+"。";
  const rel={subject:b,object:a,itemText:opposite,label:action},event={roles:{subject:[b],object:[a]},itemText:opposite,label:action};
  for(const repairReply of [{},{relations:[rel],events:[event]}]){
    const calls=[], layers=await call(text,opposite,{action,calls,repairReply});
    assert.equal(calls.length,2);
    for(const task of actions) {
      if(!repairReply[task])assert.equal(layers[task].error.code,"conflictingQuoteRoles");
      else {
        const i=layers[task].result.items[0];
        assert.equal((i.subject??i.roles.subject[0]).spans[0].start,[...text.slice(0,text.indexOf(opposite))].length);
      }
    }
  }
});
test("empty arrays cannot erase a prior explicit conflict even if a later chunk omits the same layer",async()=>{
  const action="采访", first="赵嘉把手册交给李宁，"+a+action+b+"，"+b+action+a+"。",tail="宋琳把共用的备用钥匙交给罗青。";
  const itemText=b+action+a, bad={relations:[{subject:a,object:b,itemText,label:action}],events:[{roles:{subject:[a],object:[b]},itemText,label:action}]};
  for(const later of [false,true]) for(const retry of [{},{relations:[],events:[]}]){
    const req={mode:"hybrid",text:first+(later?tail:""),tasks:[...actions,"paragraphs"],requestId:"multichunk",revisionId:"r"};
    const calls=[];
    const res=await annotate(req,{...cfg,maxOutputTokens:1024},{mode:"hybrid",autoRepair:true,useCache:false,concurrency:1,providerCall:async(_,part)=>{
      calls.push(part);return {payload:part===tail?{}:calls.length===1?bad:retry,log:{}};
    }});
    validateResponse(req,res);
    for(const task of actions){
      assert.equal(res.layers[task].error.code,"conflictingQuoteRoles");
      assert.equal(res.layers[task].result,null);
    }
    assert.deepEqual(calls,later?[first,first,tail]:[first,first]);
    assert.equal(res.layers.paragraphs.status,"success");
  }
  // No preceding contradiction: ordinary fresh hybrid empty behavior is untouched.
  const req={mode:"hybrid",text:first,tasks:[...actions,"paragraphs"],requestId:"empty-only",revisionId:"r"};
  const fresh=await annotate(req,cfg,{mode:"hybrid",autoRepair:false,useCache:false,providerCall:async()=>({payload:{relations:[],events:[]},log:{}})});
  validateResponse(req,fresh);
  for(const task of actions)assert.equal(fresh.layers[task].result.items.length,3);
});
