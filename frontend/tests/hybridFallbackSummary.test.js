import assert from "node:assert/strict";
import test from "node:test";
import { hybridFallbackSummary } from "../src/annotationPresentation.js";

function receipt() {
  return {
    state: "success", request: { mode: "hybrid" },
    response: {
      execution: {
        mode: "hybrid", localFallbackLayers: ["ner", "segmentation", "keywords", "pos", "ner"],
        localFallbackReasons: { keywords: "providerAuthentication", ner: "providerAuthentication" },
      },
      layers: Object.fromEntries(["segmentation", "keywords", "pos", "ner"].map(task => [task, { status: "success" }])),
    },
  };
}

test("groups recovered layers in display order, not every layer with a local attempt", () => {
  const job = receipt();
  assert.equal(hybridFallbackSummary(job), "关键词、命名实体（供应商认证未通过）");
  job.state = "partialFailure";
  for (const [code, label] of [["emptyCompletion", "模型返回空内容"], ["emptyLayer", "模型该层未给出标注"], ["invalidJson", "模型返回的 JSON 无法解析"],
    ["providerUnavailable", "模型服务不可用"]]) {
    job.response.execution.localFallbackReasons.ner = code;
    assert.equal(hybridFallbackSummary(job), "关键词（供应商认证未通过）；命名实体（" + label + "）");
  }
});

test("mode, terminal status, and matching recovery metadata are required", () => {
  for (const mode of ["local", "model"]) {
    const job = receipt();
    job.request.mode = mode; assert.equal(hybridFallbackSummary(job), "");
    job.request.mode = "hybrid"; job.response.execution.mode = mode;
    assert.equal(hybridFallbackSummary(job), "");
  }
  for (const state of ["queued", "running", "failed", "interrupted"]) {
    const job = receipt(); job.state = state; assert.equal(hybridFallbackSummary(job), "");
  }
  for (const reasons of [null, {}, ["providerAuthentication"], {ner: null}, {ner: " "}, {ner: {message: "details"}}]) {
    const job = receipt(); job.response.execution.localFallbackReasons = reasons; assert.equal(hybridFallbackSummary(job), "");
  }
  const job = receipt(); job.response.execution.localFallbackLayers = ["segmentation", "ner"];
  job.response.layers.ner.status = "failed"; assert.equal(hybridFallbackSummary(job), "");
  assert.equal(hybridFallbackSummary(null), "");
  assert.equal(hybridFallbackSummary({}), "");
});

test("arbitrary provider messages and unknown layer IDs never appear in the notice", () => {
  const job = receipt(), run = job.response.execution;
  run.localFallbackLayers.push("unknown-task", "constructor");
  run.localFallbackReasons = {ner: "internal details or user text", keywords: "constructor", "unknown-task": "providerAuthentication", constructor: "invalidLabel"};
  assert.equal(hybridFallbackSummary(job), "关键词、命名实体（其他原因）");
});
