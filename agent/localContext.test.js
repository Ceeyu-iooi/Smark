import test from "node:test";
import assert from "node:assert/strict";
import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";
import {enrichLocalStructure,nonFactualContext,structuralItems} from "./localStructure.js";

async function local(text,frames=[]) {
  const request={mode:"local",requestId:"context",revisionId:"v",text,tasks:["relations","events"]};
  const result=await annotate(request,null,{mode:"local",useCache:false,localNlp:{frames},
    providerCall:()=>assert.fail("unexpected provider")});
  validateResponse(request,result);
  assert.equal(result.execution.networkCalls,0);
  return result.layers;
}

test("fiction is checked even when syntax is unavailable and the taxonomy has a lexical match",async()=>{
  for(const prefix of ["在这部电影里","故事中","小说《初雪》中","漫画里","剧本中"]) {
    const text=prefix+"曹鹏与赵芳共同设计了广告牌。";
    const layers=await local(text);
    for(const layer of [layers.relations,layers.events]) {
      assert.notEqual(layer.status,"success");
      assert.equal(layer.error.code,"localNoEvidence");
      assert.match(layer.error.message,/虚构叙述/u);
      assert.equal(layer.error.retryable,false);
    }
    assert.equal(await enrichLocalStructure({mode:"local",tasks:["events"],text},null,null,
      ()=>assert.fail("fiction should not trigger analysis")),null);
  }
  for(const text of ["周芳出版了小说。","电影公司购买了设备。","小说家张亮购买了电脑。"])
    assert.equal(nonFactualContext(text),false);
});

test("a named witness or a location is not part of the event actor",async()=>{
  for(const [text,details,actor] of [
    ["在李敏陪同时周平购买了书包。",{subjects:[[6,8]],background:[0,6]},"周平"],
    ["周平在李敏指导下设计了书包。",{subjects:[[0,2]],background:[2,8]},"周平"],
    ["周平在武汉设计了书包。",{subjects:[[0,2]],location:[3,5]},"周平"]
  ]) {
    const n=text.length;
    const frame={...details,span:[0,n],predicate:[n-6,n-4],object:[n-3,n-1]};
    const result=await local(text,[frame]);
    const roles=result.events.result.items[0].roles;
    assert.deepEqual(roles.subject.map(r=>r.itemText),[actor]);
    assert.deepEqual(roles.location?.map(r=>r.itemText)??[],details.location?["武汉"]:[]);
    assert.equal(result.relations.result.items[0].subject.itemText,actor);
    assert.throws(()=>structuralItems("events",text,[{...frame,background:[1,7]}]));
  }
});

test("ordered clauses retain the second mention and reject missing or shifted connective spans",async()=>{
  const text="李伟购买了书包，随后李伟购买了书包。";
  const second={connective:[8,10],subjects:[[10,12]],predicate:[12,14],object:[15,17],span:[8,18]};
  const rows=[[0,2,4,5,7],second];
  for(const task of ["events","relations"]) {
    const items=structuralItems(task,text,rows);
    assert.deepEqual(items.map(i=>(i.subject??i.roles.subject[0]).spans[0].start),[0,10]);
    for(const connective of [null,[7,9],[8,11]])
      assert.throws(()=>structuralItems(task,text,[rows[0],{...second,connective}]));
    assert.throws(()=>structuralItems(task,text.replace("随后","假如"),rows));
    const filing=text.replace("随后李伟购买了书包","之后李伟申报了项目");
    assert.equal(structuralItems(task,filing,rows).length,1);
    assert.throws(()=>structuralItems(task,filing,[rows[0]]));
  }
});

test("do not assert plans, alleged purchases or a predicate inside a noun",async()=>{
  for(const text of ["许平和李芳准备共同购买相机。","周强似乎购买了画册。","有人谎称刘洋购买了工具。","王强提出了购买申请。"]) {
    for(const l of Object.values(await local(text)))assert.notEqual(l.status,"success",text);
  }
  const l=await local("徐军与王华签署了合作协议。",[
    {span:[0,13],subjects:[[0,2],[3,5]],predicate:[5,7],object:[8,12]}]);
  assert.deepEqual(l.relations.result.items.map(r=>[r.subject.itemText,r.label,r.object.itemText]),
    [["徐军","签署","合作协议"],["王华","签署","合作协议"]]);
  assert.deepEqual(l.events.result.items[0].roles.subject.map(r=>r.itemText),["徐军","王华"]);
});

test("passive direction and recipient require a complete, correctly positioned marker",()=>{
  const repair="相机被张华修复了。";
  const passive={span:[0,9],marker:[2,3],subjects:[[3,5]],predicate:[5,7],object:[0,2]};
  const [event]=structuralItems("events",repair,[passive]);
  assert.deepEqual([event.roles.subject[0].itemText,event.roles.object[0].itemText],["张华","相机"]);
  const delivery="赵亮将画册转交给了陈云。";
  const frame={span:[0,12],marker:[2,3],subjects:[[0,2]],predicate:[5,8],object:[3,5],recipient:[9,11]};
  const [edge]=structuralItems("relations",delivery,[frame]);
  assert.deepEqual([edge.subject.itemText,edge.label,edge.object.itemText],["赵亮","转交给","陈云"]);
  assert.equal(structuralItems("events",delivery,[frame])[0].roles.object[0].itemText,"画册");
  for(const patch of [{marker:[5,6]},{marker:null},{recipient:[0,2]},{predicate:[5,7]}])
    assert.throws(()=>structuralItems("relations",delivery,[{...frame,...patch}]));
  assert.throws(()=>structuralItems("events",repair.replace("被","将"),[passive]));
  assert.throws(()=>structuralItems("events",delivery.replace("将","想"),[frame]));
});
