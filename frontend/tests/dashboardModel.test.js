import { test } from "node:test";
import assert from "node:assert/strict";
import { dashboardModel, annotationCoverage, entityWindows, entityRowsWithValues } from "../src/dashboardModel.js";

test("dashboard excludes archived texts and counts only actual task states", () => {
  const model = dashboardModel(
    [{ id: "a", archived: false }, { id: "b", archived: true }],
    [{ state: "queued" }, { state: "running" }, { state: "partialFailure" }, { state: "success" }],
    { savedCount: 1, itemCounts: { ner: 3, segmentation: 8, keywords: 0 }, entityLabels: { PERSON: 2, LOCATION: 1 } },
  );
  assert.equal(model.activeCount, 1);
  assert.deepEqual(model.recent.map((item) => item.id), ["a"]);
  assert.equal(model.running, 2);
  assert.equal(model.failed, 1);
  assert.deepEqual(model.rows.map((item) => item.key), ["ner"]);
  assert.equal(model.entityTotal, 3);
  assert.deepEqual(dashboardModel([], [], {itemCounts:{segmentation:8}}).rows, []);
});

test("empty dashboard values do not invent data", () => {
  const model = dashboardModel();
  assert.equal(model.activeCount, 0);
  assert.equal(model.savedCount, 0);
  assert.equal(model.running, 0);
  assert.equal(model.entityTotal, 0);
  assert.deepEqual(model.rows, []);
});

test("coverage uses the distinct current-document count, including pending saves", () => {
  assert.deepEqual(annotationCoverage({documentCount: 8, savedCount: 3, annotatedCount: 5}), {total: 8, annotated: 5, pending: 3, ratio: 5/8});
  assert.equal(annotationCoverage({documentCount: 0, annotatedCount: 0}).ratio, null);
  assert.deepEqual(annotationCoverage({documentCount: 3, annotatedCount: 0}), {total: 3, annotated: 0, pending: 3, ratio: 0});
});
test("article windows always produce distinct views including a 23-document corpus", () => {
  assert.deepEqual(entityWindows(0), [0]); assert.deepEqual(entityWindows(1), [0]);
  assert.deepEqual(entityWindows(4), [1,0]); assert.deepEqual(entityWindows(23), [5,10,20,0]);
  assert.deepEqual(entityWindows(100), [5,10,20,50,0]); assert.deepEqual(entityWindows(156), [5,10,20,50,100,0]);
});

test("article entity chart uses real entity-bearing snapshots before range limits", () => {
  const recent = Array.from({length:75}, (_, index) => index % 6 ? {PERSON:75-index, LOCATION:1} : {});
  recent.splice(6,0,{PERSON:0,LOCATION:0});
  recent.push({OTHER:-1},{NULL:null},{TEXT:"1"});
  const filtered = entityRowsWithValues(recent);
  assert.equal(filtered.length,62);
  assert.deepEqual(entityWindows(filtered.length),[5,10,20,50,0]);
  const newest50 = filtered.slice(0,50);
  assert.equal(newest50.length,50);
  assert.equal(newest50[0].PERSON,74);
  assert.ok(newest50.every(row => Object.values(row).some(n=>n>0)));
  const graphOrder = [...newest50].reverse().map(row=>row.PERSON);
  assert.equal(graphOrder.at(-1),74);
  assert.ok(graphOrder.every((n,i)=>!i||n>graphOrder[i-1]));
  assert.deepEqual(entityRowsWithValues([{}, {PERSON:0}, {PERSON:2,LOCATION:0}, null]), [{PERSON:2}]);
});
