import {test} from "node:test";
import assert from "node:assert/strict";
import {inspectWorkspace} from "../src/workspaceTools.js";
import {layerGraph} from "../src/flowModel.js";

test("guide tools use only known reads with consistent counts",async()=>{
  const reads=[];
  const read=async path=>{reads.push(path);return {documentCount:6,savedCount:4};};
  assert.equal((await inspectWorkspace("dashboard",read))[2][1],2);
  for(const key of ["/settings","__proto__","constructor","delete"])
    await assert.rejects(inspectWorkspace(key,read));
  assert.deepEqual(reads,["/statistics"]);
  await assert.rejects(inspectWorkspace("statistics",async()=>({documentCount:0,savedCount:1})));
});
test("same-named leaves are independent, segmentation is not counted twice",()=>{
  const stats={itemCounts:{pos:5,segmentation:5,events:1,relations:2},layerLabels:{
    pos:{VERB:3,PUNCT:2},events:{其他:1},relations:{其他:2}
  }};
  const {links,data,columns}=layerGraph(stats);
  assert.equal(columns,4);
  assert.equal(links.filter(e=>e.source==="root").reduce((n,e)=>n+e.value,0),8);
  assert.equal(data.filter(n=>n.name.endsWith("-其他")).length,2);
  assert.equal(links.find(e=>e.target==="pos-VERB").value,3);
});
