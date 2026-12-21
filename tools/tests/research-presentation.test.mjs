import test from "node:test";
import assert from "node:assert/strict";
import {cellValue,cellReason,rateText,trendSegments,trainingFigureSummary,hasReport,isTraining,signedChange} from "../../frontend/src/researchPresentation.js";
const metrics=(x)=>({documents:1,eligibleDocuments:1,precisionAt5:x,mrrAt10:x});
const report={schema:"smark.keyphrase-recurrence.v1",objective:"phrase_recurrence",humanGold:false,
  epochs:[{epoch:1,dev:metrics(.4)},{epoch:2,dev:metrics(.5)}],selectedEpoch:2,
  test:{baseline:metrics(.4),trained:metrics(.5)},splits:{train:4,dev:2,test:1}};
test("zero measurement is not equivalent to missing/no gold or unmeasured",()=>{
  const layer={requested:4,succeeded:3,goldDocuments:2,micro:{f1:0}};
  const m={measurement:"measured",layers:{ner:layer}};
  assert.equal(cellReason(m,"ner","f1"),"0.0%");
  assert.equal(cellReason(m,"events","f1"),"未请求");
  assert.equal(cellReason({measurement:"not-run"},"ner","f1"),"未实测");
  assert.equal(cellReason({...m,layers:{ner:{...layer,goldDocuments:0}}},"ner","f1"),"无金标");
  assert.equal(cellValue({...m,layers:{ner:{...layer,goldDocuments:0}}},"ner","completion"),.75);
  assert.equal(rateText(2),"—");assert.equal(rateText(null),"—");
});
test("curve breaks at gaps and preserves epoch distances rather than equal spacing",()=>{
  const points=[1,2,4,7].map((epoch,i)=>({epoch,dev:metrics([0,.2,null,1][i])}));
  const segments=trendSegments(points,"precisionAt5",60,100);
  assert.deepEqual(segments.map(s=>s.map(p=>[p.x,p.y])),[[[0,100],[10,80]],[[60,0]]]);
});
test("public exporter only serializes named aggregate fields at every depth",()=>{
  const d=structuredClone(report);d.unknown="SENSITIVE";d.epochs[0].dev.words=["SENSITIVE"];d.splits.source="SENSITIVE";d.test.trained.examples=["SENSITIVE"];d.splits.train="SENSITIVE";d.paired95={mrrAt10:["SENSITIVE",0]};d.extra="SENSITIVE";
  const clean=trainingFigureSummary(d);
  assert.ok(!JSON.stringify(clean).includes("SENSITIVE"));assert.equal(clean.splits.train,null);
  assert.deepEqual(clean.paired95,{precisionAt5:null,mrrAt10:null});
  assert.equal(isTraining({...report,humanGold:true}),false);
  assert.equal(isTraining({...report,selectedEpoch:4}),false);
  assert.equal(isTraining({...report,epochs:[report.epochs[1],report.epochs[0]]}),false);
  assert.equal(signedChange(.11),"+11.0 个百分点");assert.equal(signedChange(.11,true),"+0.110");
});
test("private dataset report may omit a fingerprint; three modes always explicit",()=>{
  const modes={local:{measurement:"measured"},hybrid:{measurement:"not-run"},model:{measurement:"not-run"}};
  const d={corpusName:"test",split:"dev",evidenceKind:"unlabelled-local",datasetFingerprint:null,modes};
  assert.ok(hasReport(d));assert.ok(!hasReport({...d,evidenceKind:"synthetic-labelled"}));
  assert.ok(!hasReport({...d,modes:{local:modes.local}}));
});
