import assert from "node:assert/strict";
import test from "node:test";
import {localSixItems} from "./localSixLayers.js";

const local=text=>localSixItems("semantic",text,{localOnly:true});
test("local paired connectives require complete clauses, protect quotes and preserve offsets",()=>{
  const t="📊本课题旨在研究通信延迟。之所以出现时延，是因为排队时间较长。这一现象表明，队列已满。";
  const items=local(t);
  assert.deepEqual(items.map(x=>x.label),["TOPIC","EXPLANATION","CONCLUSION"]);
  for(const item of items)
    assert.equal([...t].slice(item.spans[0].start,item.spans[0].end).join(""),item.itemText);
  for(const text of ["之所以延误。","这说明书丢了。","这说明了什么？","他说：“这表明实验结束。”","本课题旨在。","所谓自然，十分重要。"])
    assert.throws(()=>local(text),{code:"localNoEvidence"});
  assert.throws(()=>localSixItems("semantic","本课题旨在降低噪声。",null));
});
