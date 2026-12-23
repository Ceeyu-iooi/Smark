import {strict as assert} from "node:assert";
import test from "node:test";
import {structuralItems} from "./localStructure.js";

test("named co-agents yield two directed edges but one joint event",()=>{
  const text="陈明与王丽共同研发了芯片。";
  const frames=[{span:[0,13],subjects:[[0,2],[3,5]],predicate:[7,9],object:[10,12]}];
  const edges=structuralItems("relations",text,frames);
  assert.deepEqual(edges.map(r=>[r.subject.itemText,r.object.itemText]),[["陈明","芯片"],["王丽","芯片"]]);
  const events=structuralItems("events",text,frames);
  assert.equal(events.length,1);
  assert.deepEqual(events[0].roles.subject.map(s=>s.spans[0].start),[0,3]);
  assert.throws(()=>structuralItems("events",text.replace("与","或"),frames));
  assert.throws(()=>structuralItems("relations",text.replace("共同","曾经"),frames));
});

test("the recipient is not the event theme, including in a repeated clause",()=>{
  const text="陈明昨天向王丽移交了显微镜。".repeat(2);
  const frames=[0,14].map(i=>({span:[i,i+14],subjects:[[i,i+2]],time:[i+2,i+4],
    recipient:[i+5,i+7],predicate:[i+7,i+9],object:[i+10,i+13]}));
  const edges=structuralItems("relations",text,frames),events=structuralItems("events",text,frames);
  assert.equal(edges[1].object.itemText,"王丽");
  assert.equal(edges[1].object.spans[0].start,19);
  assert.equal(events[1].roles.object[0].itemText,"显微镜");
  assert.equal(events[1].roles.time[0].spans[0].start,16);
  assert.throws(()=>structuralItems("relations",text,[frames[0]]));
  assert.throws(()=>structuralItems("events",text,[frames[0],{...frames[1],recipient:[5,7]}]));
});

test("place, time, passive and quoted evidence cannot be moved or fabricated",()=>{
  const t="昨天，陈明在上海购买了电脑。";
  const frame={subjects:[[3,5]],predicate:[8,10],object:[11,13],span:[0,14],time:[0,2],location:[6,8]};
  const [e]=structuralItems("events",t,[frame]);
  assert.equal(e.roles.location[0].itemText,"上海");
  assert.equal(e.roles.time[0].itemText,"昨天");
  for(const change of [{time:null},{subjects:[[3,6]]},{location:[5,8]},{span:[0,16]},{object:[9,10]}])
    assert.throws(()=>structuralItems("events",t,[{...frame,...change}]));
  for(const text of [t.replace("昨天","据说"),t.replace("昨天","如果"),"“"+t+"”"])
    assert.throws(()=>structuralItems("events",text,[frame]));
  const [edge]=structuralItems("relations","合同由王丽签署。",[{span:[0,8],subjects:[[3,5]],predicate:[5,7],object:[0,2]}]);
  assert.deepEqual([edge.subject.itemText,edge.object.itemText],["王丽","合同"]);
});
