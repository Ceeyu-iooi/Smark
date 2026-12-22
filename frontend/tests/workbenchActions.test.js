import assert from "node:assert/strict";
import test from "node:test";
import { posLabels } from "../../agent/contract.js";
import { posNames, labelNames } from "../src/api.js";
import { draftSignature, saveAction } from "../src/workbenchActions.js";

const document = {
  id: "doc", currentRevisionId: "rev", currentSnapshotId: "saved",
  snapshot: { jobId: "first", producerKind: "automatic" },
};
const candidate = {
  id: "next", documentId: "doc", revisionId: "rev",
  state: "success", response: { layers: { ner: { status: "success" } } },
};
const action = (patch = {}) => saveAction({ document, completedLayers: 1, conflictReviewed: true, ...patch });

function feedback(patch, text) {
  const result = action(patch);
  assert.equal(result.kind, "notice");
  assert.match(result.text, text);
}

test("未改动只给出已保存提示，未保存过的空文档、历史、归档和只读状态不会误报写入", () => {
  feedback({}, /已保存，无需重复提交/);
  feedback({ document: { ...document, snapshot: null, currentSnapshotId: null } }, /已保存，无需重复提交/);
  feedback({ document: { id: "new" } }, /没有需要保存的修改/);
  for (const view of [{}, { candidate }, { editing: true, draftCount: 2 }, { sourceEditing: true, sourceChanged: true }]) {
    feedback({ ...view, historical: true }, /只读/);
    feedback({ ...view, document: { ...document, archived: true } }, /只读/);
  }
});

test("仅允许发布当前文档、当前修订且未保存过的成功候选", () => {
  for (const state of ["queued", "running"])
    feedback({ candidate: { ...candidate, state } }, /尚未完成/);
  for (const state of ["failed", "interrupted"])
    feedback({ candidate: { ...candidate, state } }, /没有可保存/);
  for (const state of ["success", "partialFailure"])
    assert.deepEqual(action({ candidate: { ...candidate, state } }), { kind: "candidate" });
  for (const patch of [{ id: null }, { revisionId: "past" }, { documentId: "other" }])
    feedback({ candidate: { ...candidate, ...patch } }, /不匹配/);
  feedback({ candidate: { ...candidate, response: null } }, /没有可保存/);
  feedback({ candidate: { ...candidate, id: "first" } }, /无需重复提交/);
  feedback({ candidate, document: { ...document, snapshot: { jobId: candidate.id, producerKind: "manual" } } }, /人工校对/);
  feedback({ candidate, completedLayers: 0 }, /没有可保存/);
  feedback({ candidate, conflictReviewed: false }, /核对/);
  feedback({ candidate, document: { ...document, permissions: { annotate: false } } }, /权限/);
});

test("原文和人工编辑优先于候选，不能重复写入或跳过冲突、权限检查", () => {
  const manual = { editing: true, draftCount: 2, candidate };
  assert.deepEqual(action(manual), { kind: "manual" });
  feedback({ ...manual, conflictReviewed: false }, /核对/);
  feedback({ ...manual, draftCount: 0 }, /标注/);
  feedback({ ...manual, document: { ...document, permissions: { annotate: false } } }, /权限/);
  const source = { candidate, sourceEditing: true, sourceChanged: true };
  assert.deepEqual(action(source), { kind: "source" });
  assert.deepEqual(action({ ...source, sourceChanged: false }), { kind: "source" });
  feedback({ ...source, sourceConflict: true }, /核对/);
  feedback({ ...source, document: { ...document, permissions: { editSource: false } } }, /权限/);
  for (const view of [manual, source, { candidate }]) feedback({ ...view, busy: true }, /正在保存/);
});

test("撤销编辑后对象属性顺序不影响草稿，条目顺序、标签、空图层仍须区分", () => {
  const original = { pos: [{ tokenIndex: 0, label: "NOUN" }], events: [{ roles: { subject: ["甲", "乙"] } }] };
  const saved = draftSignature(original);
  assert.equal(saved, draftSignature({ events: original.events, pos: [{ label: "NOUN", tokenIndex: 0 }] }));
  assert.notEqual(saved, draftSignature({ ...original, pos: [{ tokenIndex: 0, label: "VERB" }] }));
  assert.notEqual(saved, draftSignature({ ...original, events: [{ roles: { subject: ["乙", "甲"] } }] }));
  assert.notEqual(saved, draftSignature({ ...original, ner: [] }));
});

test("all supported POS labels retain a unique code with the same Chinese caption across surfaces", () => {
  assert.deepEqual(Object.keys(posNames).sort(), [...posLabels].sort());
  for (const id of posLabels) {
    assert.match(posNames[id], /^\p{Script=Han}+$/u);
    assert.equal(labelNames[id], posNames[id]);
  }
  assert.equal(posNames.PROPN, "专有名词");
  assert.equal(posNames.CCONJ, "并列连词");
});
