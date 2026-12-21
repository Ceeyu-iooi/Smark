import test from "node:test";
import assert from "node:assert/strict";
import {hybridLocalEntityComparison as compare} from "../src/annotationPresentation.js";

function fixture(){
  const document={id:"d",currentRevisionId:"r",revision:{textBody:"🎒李明到了武汉。"}};
  const advisory={count:1,rows:[{start:5,end:7,label:"LOCATION"}]};
  const ner={status:"success",result:{revisionId:"r",items:[{spans:[{start:1,end:3}]}]}};
  const job={documentId:"d",revisionId:"r",request:{mode:"hybrid"},state:"success",
    response:{revisionId:"r",textLength:8,execution:{mode:"hybrid",localNerComparison:advisory},layers:{ner}}};
  return {document,job,advisory,ner};
}
test("render only original text and do not import an advisory",()=>{
  const {document,job}=fixture();const original=structuredClone(job);
  assert.deepEqual(compare(document,job),{count:1,rows:[{start:5,end:7,label:"LOCATION",itemText:"武汉"}]});
  assert.deepEqual(job,original);
});
test("hide stale, overlapping and invalid advisory receipts",()=>{
  for(const change of [
    f=>f.document.currentRevisionId="r2", f=>f.job.documentId="wrong", f=>f.job.response.revisionId="wrong",
    f=>f.job.response.execution.mode="model", f=>f.job.request.mode="local", f=>f.job.state="running",
    f=>f.job.response.execution.localFallbackLayers=["ner"], f=>f.ner.status="failed",
    f=>f.advisory.rows[0].start=2, f=>f.advisory.rows[0].label="OTHER",
    f=>f.advisory.rows[0].end=100, f=>f.advisory.rows.push(null), f=>f.advisory.count=-1,
  ]){
    const f=fixture();change(f);assert.equal(compare(f.document,f.job),null);
  }
});
