import test from "node:test";
import assert from "node:assert/strict";
import {modelPosFailureReason} from "../src/annotationPresentation.js";

const raw = 'synthetic-provider-detail <span>do not render</span>';
const doc = {id:"document", currentRevisionId:"revision", revision:{textBody:"林岚借书。"}};
const makeJob = (code = "invalidPos") => ({
  id:"jid",
  documentId:doc.id,
  revisionId:doc.currentRevisionId,
  state:"partialFailure",
  provider:"fixture",
  request:{requestId:"jid",revisionId:doc.currentRevisionId,text:doc.revision.textBody,tasks:["pos","keywords"],mode:"model"},
  response:{
    requestId:"jid", revisionId:doc.currentRevisionId, status:"partialFailure",
    execution:{mode:"model"}, effectiveTasks:["segmentation","pos","keywords"],
    layers:{
      segmentation:{status:"success",result:{resultId:"seg",revisionId:doc.currentRevisionId,items:[]}},
      pos:{status:"failed",result:null,error:{code,message:raw},attempts:[{
        attemptId:"current",provider:"fixture",status:"failed",error:{code,message:raw},
      }]},
    },
  },
});
const generic = "词性未通过校验。";

test("pure-model POS reasons are code-derived and keep unrelated causes distinct", () => {
  const cases = {
    invalidPos:/可能不受支持或前后不一致/,
    posCountMismatch:/数量与分词词数不一致/,
    retainedSegmentationMismatch:/词面或词界.*对不上/,
    incompleteCompletion:/没有完整返回/,
    invalidJson:/JSON 无法解析/,
    providerTimeout:/响应超时/,
    invalidProviderResponse:/格式不符合要求/,
    emptyCompletion:/没有返回内容/,
    incompleteTokens:/分词.*没有覆盖完整原文/,
    tokenMismatch:/分词与原文对不上/,
    missingTokens:/没有返回可核对的分词/,
    posDependencyMismatch:/无法与本次分词结果逐项对应/,
  };
  for (const [code,want] of Object.entries(cases)) {
    const job=makeJob(code), before=structuredClone(job);
    const reason=modelPosFailureReason(doc,job);
    assert.match(reason,want,code);
    assert.ok(!reason.includes(raw),code);
    assert.deepEqual(job,before,code);
  }
  for (const code of ["unrecognizedProviderMessage","__proto__","constructor"])
    assert.equal(modelPosFailureReason(doc,makeJob(code)),generic);
});

test("dependency notice requires an actually failed segmentation layer", () => {
  const j=makeJob("dependencyFailed");
  assert.equal(modelPosFailureReason(doc,j),generic);
  j.response.layers.segmentation={status:"failed",result:null};
  assert.match(modelPosFailureReason(doc,j),/分词未通过/);
  j.response.layers.segmentation.result={};
  assert.equal(modelPosFailureReason(doc,j),generic);
});

test("linked retries use the original agent request ID but only the appended POS attempt", () => {
  const j=makeJob("providerTimeout");
  j.previousJobId=j.id; j.id="retry-jid";
  const prior={attemptId:"prior",provider:"local",status:"failed",error:{code:"posCountMismatch",message:raw}};
  j.response.layers.pos.attempts.unshift(prior);
  assert.match(modelPosFailureReason(doc,j),/响应超时/);
  j.response.layers.pos.attempts.push(prior);
  assert.equal(modelPosFailureReason(doc,j),generic);
});

test("stale or ambiguous model receipts cannot get a specific POS cause", () => {
  const mismatch=[
    j=>j.documentId="other",
    j=>j.id="different-unlinked-job",
    j=>j.revisionId="old",
    j=>j.request.revisionId="old",
    j=>j.response.revisionId="old",
    j=>j.request.text="原文已改变。",
    j=>j.response.requestId="some-other-agent-request",
    j=>j.state="running",
    j=>j.state="interrupted",
    j=>j.response.status="failed",
    j=>j.request.tasks=["ner"],
    j=>j.response.effectiveTasks=["segmentation"],
    j=>j.response.layers.pos.result={},
    j=>j.response.layers.pos.attempts=[],
    j=>j.response.layers.pos.attempts.push({...j.response.layers.pos.attempts[0]}),
    j=>j.response.layers.pos.attempts[0].provider="local",
    j=>j.response.layers.pos.attempts[0].status="success",
    j=>j.response.layers.pos.attempts[0].error.code="posCountMismatch",
  ];
  for (const mut of mismatch) {
    const j=makeJob();mut(j);
    assert.equal(modelPosFailureReason(doc,j),generic,mut.toString());
  }
  assert.equal(modelPosFailureReason(doc,makeJob(),true),generic);
});

test("local, hybrid, mixed routing metadata, and successful POS keep their existing presentation", () => {
  for (const [requestMode,receiptMode] of [["local","local"],["hybrid","hybrid"],["model","hybrid"],["hybrid","model"],["model",null]]) {
    const j=makeJob();j.request.mode=requestMode;j.response.execution.mode=receiptMode;
    assert.equal(modelPosFailureReason(doc,j),null);
  }
  const j=makeJob();j.response.layers.pos.status="success";
  assert.equal(modelPosFailureReason(doc,j),null);
});
