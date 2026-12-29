import { randomUUID } from "node:crypto";
import { validateResponse } from "./contract.js";
import { draftTransportFailures } from "./editableDraft.js";

const sparseTasks = new Set(["relations","events","intent","sentiment","semantic"]);
const unavailable = new Set([...draftTransportFailures,"providerRefusal","missingApiKey",
  "invalidEndpoint","localNlpUnavailable","dependencyUnavailable","invalidDependency"]);

// The analyzer first builds a strict receipt. The workbench publishes the
// grounded subset, without making another inference or guessing missing labels.
// Old receipts remain immutable and can still be validated and retried.
export function directAnnotation(request, receipt) {
  if (!receipt.editableDraft) return receipt;
  validateResponse(request, receipt);
  const {editableDraft, partialSpeechReview, ...response} = receipt;
  const layers = response.layers = {...receipt.layers};
  const execution = response.execution = {...receipt.execution};
  const retained = execution.retainedEditableDraftLayers || [];
  delete execution.retainedEditableDraftLayers;
  for (const task of receipt.effectiveTasks) {
    const draft = editableDraft.tasks[task], prior = layers[task];
    if (!draft || prior.status !== "failed" || retained.includes(task)) continue;
    const reason = prior.error.code;
    // Only a completed local analysis with no evidence can yield an empty
    // observation. Missing tools, malformed answers and outages stay failures.
    const abstained = request.mode === "local" && reason === "localNoEvidence" && sparseTasks.has(task);
    if (!draft.items.length && !abstained) continue;
    if (unavailable.has(reason) && draft.source !== "local") continue;
    if (task === "pos" && layers.segmentation.status !== "success") continue;
    const now = new Date().toISOString();
    const attempt = {attemptId:randomUUID(),provider:"local",model:"groundedSubset",
      startedAt:now,finishedAt:now,status:"success",error:null,
      source:draft.items.length ? draft.source : "abstained"};
    layers[task] = {...prior,status:"success",error:null,attempts:[...prior.attempts,attempt],
      result:{resultId:randomUUID(),revisionId:request.revisionId,specVersion:"1.1.0",
        producerKind:"automatic",dependencyResultId:task==="pos"?layers.segmentation.result.resultId:null,
        items:draft.items}};
    if (task === "ner") {
      delete response.entityReview;
      delete response.independentLocalNer;
      delete response.failedBlockEntityReview;
    }
    if (task === "sentiment") delete response.localSentimentReview;
    for (const field of ["modelAssertionReview","roleOccurrenceReview"]) {
      if (!response[field]?.tasks?.[task]) continue;
      const tasks = {...response[field].tasks};
      delete tasks[task];
      if (Object.keys(tasks).length) response[field] = {...response[field],tasks};
      else delete response[field];
    }
  }
  const count = receipt.effectiveTasks.filter(t=>layers[t].status==="success").length;
  response.status = count === receipt.effectiveTasks.length ? "success" : count ? "partialFailure" : "failed";
  return validateResponse(request,response);
}
