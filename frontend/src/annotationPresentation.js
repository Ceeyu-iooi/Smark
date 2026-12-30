import { exactRoleOccurrenceReview, roleReviewLimit, roleReviewSource } from "../../agent/roleOccurrenceReview.js";
import { entityNames, stateNames, taskNames } from "./api.js";

// These local layers return review candidates, not exhaustive analyses.
const experimentalLocalLayers = new Set(["relations", "events", "sentiment", "intent", "semantic", "errors"]);
const stableLocalLayers = new Set(["segmentation", "keywords", "pos", "ner", "paragraphs"]);

export const isExperimentalLocalLayer = task => experimentalLocalLayers.has(task);
export function selectableAnnotationLayers(tasks, mode) {
  return tasks.filter(task => mode !== "local" || stableLocalLayers.has(task) || isExperimentalLocalLayer(task));
}
export const localNoEvidenceMessage = "本地规则未找到足够证据，未生成候选；可人工补标。";
const localReasons = new Map([
  ["errors", "未检出可确认的错字或重复录入，仍可人工校对。"],
  ["events", "未能确认事件动作及其原文依据，可手动圈选事件。"],
  ["relations", "未能同时确认关系和双方位置，可手动指定主体与客体。"],
  ["intent", "部分句子意图不明确，未生成整篇候选。"],
  ["semantic", "未能可靠识别篇章结构，可手动标记主题、解释或结论。"],
  ["sentiment", "部分句子情感不明确，未生成整篇候选。"],
]);
export const isLocalNoEvidence = layer => layer?.status === "failed" && layer.error?.code === "localNoEvidence";
const narrativeReason = "原文包含虚构叙述，未将情节标为现实事实。需要标注情节时，请手动圈选。";
export const isNarrativeAbstention = (task, layer) =>
  (task === "events" || task === "relations") && isLocalNoEvidence(layer) && layer.error.message === narrativeReason;
export const localNoEvidenceReason = (task, layer) =>
  isNarrativeAbstention(task, layer) ? narrativeReason : localReasons.get(task) ?? localNoEvidenceMessage;

const fallbackReasonNames = new Map([
  ["providerAuthentication", "供应商认证未通过"],
  ["cacheBusy", "缓存被其他任务占用，未重复调用模型"],
  ["cacheUnavailable", "缓存暂不可用，未重复调用模型"],
  ["providerUnavailable", "模型服务不可用"],
  ["providerTimeout", "模型服务超时"],
  ["providerHttpError", "模型服务请求失败"],
  ["providerRateLimited", "模型服务限流"],
  ["providerRefusal", "模型拒绝返回标注"],
  ["emptyCompletion", "模型返回空内容"],
  ["invalidJson", "模型返回的 JSON 无法解析"],
  ["invalidProviderResponse", "模型服务响应格式不符"],
  ["incompleteCompletion", "模型未完整生成"],
  ["missingLayer", "模型未返回该层"],
  ["emptyLayer", "模型该层未给出标注"],
  ["invalidLabel", "模型返回了不支持的标签"],
  ["unanchoredProviderEntities", "已拒绝无原文依据的全部远端实体，保留独立本地校验结果"],
  ["conflictingReferencesAfterRepair", "远端实体编号或位置冲突，已回退独立本地候选，仍需复核"],
  ["unanchoredProviderEntitiesAfterRepair", "已拒绝首轮及补跑全部无原文依据的远端实体，保留远端调用前的独立本地校验结果"],
  ["invalidAnnotation", "模型结果未通过校验"],
]);

/** Only a completed local layer with an explicit recovery reason is a fallback.
 * A local-first layer can appear in localFallbackLayers without a model fault. */
export function hybridFallbackSummary(job) {
  const run = job?.response?.execution;
  if (run?.mode !== "hybrid" || (job.request?.mode ?? "hybrid") !== "hybrid" ||
      !["success", "partialFailure"].includes(job.state) || !Array.isArray(run.localFallbackLayers)) return "";
  const reasons = run.localFallbackReasons;
  if (!reasons || typeof reasons !== "object" || Array.isArray(reasons)) return "";
  const groups = new Map();
  for (const [task, name] of Object.entries(taskNames)) {
    const layer = job.response.layers?.[task];
    if (!run.localFallbackLayers.includes(task) || layer?.status !== "success" ||
        !Object.hasOwn(reasons, task) || typeof reasons[task] !== "string" || !reasons[task].trim()) continue;
    const reason = fallbackReasonNames.get(reasons[task]) ?? "其他原因";
    if (!groups.has(reason)) groups.set(reason, []);
    groups.get(reason).push(name);
  }
  return [...groups].map(([reason, names]) => names.join("、") + "（" + reason + "）").join("；");
}

/** The receipt contains only source coordinates. Re-ground them against the
 * current revision before displaying an advisory; never import them. */
export function hybridLocalEntityComparison(document, job) {
  const run = job?.response?.execution;
  const layer = job?.response?.layers?.ner;
  const candidate = run?.localNerComparison;
  const revisionId = document?.currentRevisionId;
  if (!revisionId || job?.documentId !== document.id || job.revisionId !== revisionId ||
      job.response?.revisionId !== revisionId || layer?.result?.revisionId !== revisionId ||
      (job.request?.mode ?? "hybrid") !== "hybrid" || run?.mode !== "hybrid" ||
      !["success","partialFailure"].includes(job.state) || layer.status !== "success" ||
      run.localFallbackLayers?.includes("ner") ||
      !Array.isArray(candidate?.rows) || !candidate.rows.length ||
      candidate.rows.length > 10 || !Number.isSafeInteger(candidate.count) ||
      candidate.count < candidate.rows.length || typeof document.revision?.textBody !== "string") return null;
  const chars = Array.from(document.revision.textBody);
  if (job.response.textLength !== chars.length) return null;
  const used = new Set(), rows = [];
  const existing = (layer.result.items ?? []).flatMap(item => item.spans ?? []);
  for (const {start, end, label} of candidate.rows.filter(row => row && typeof row === "object")) {
    const key = JSON.stringify([start,end,label]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start ||
        end > chars.length || end-start > 80 || !Object.hasOwn(entityNames,label) ||
        used.has(key) || existing.some(span => span.start < end && start < span.end)) return null;
    used.add(key);
    rows.push({start,end,label,itemText:chars.slice(start,end).join("")});
  }
  return rows.length === candidate.rows.length ? {rows,count:candidate.count} : null;
}

/** Job-level failures are distinct from per-layer validation failures. Only
 * display known backend messages; arbitrary provider text can include source data. */
export function jobFailureSummary(job) {
  if (!job || !["failed", "interrupted", "partialFailure"].includes(job.state)) return "";
  const error = job.errorMessage;
  if (job.state === "interrupted" || error === "服务曾中断，未形成完整回执；显式重试可能重新调用全部层，请先核对供应商记录。")
    return "服务中断，任务没有形成完整回执；重试前请核对供应商调用记录。";
  if (error === "调用超时，未自动重发；请核对后显式重试。")
    return "智能体整体调用超时，尚未形成完整回执；请核对后再重试。";
  if (error === "智能体暂不可用，请检查本地 Node.js 与模型配置。")
    return "智能体暂不可用，请检查本地运行环境与模型服务。";
  if (error === "调用未完成，未自动重发。")
    return "任务执行或结果提交中断，未自动重发。";
  return "任务未形成完整回执；尚未确认具体中断原因。";
}

/** Local reuse counts chunk/layer pairs. Provider caching counts only input tokens. */
export function executionSummary(run) {
  if (!run) return "";
  const parts = [];
  if (Number.isFinite(run.durationMs)) {
    parts.push(run.durationMs < 1000 ? `${run.durationMs} 毫秒` : `${(run.durationMs / 1000).toFixed(1)} 秒`);
  }
  if (Number.isInteger(run.networkCalls)) parts.push(`远程 ${run.networkCalls} 次`);
  if (run.repairCalls > 0) parts.push(`自动补跑 ${run.repairCalls} 次，恢复 ${run.repairedChunkLayers ?? 0} 个分块层`);
  if (run.requestedLayers > 0 && Number.isInteger(run.reusedLayers)) {
    parts.push(`分块图层复用 ${run.reusedLayers}/${run.requestedLayers}`);
  } else if (run.localCacheHits) parts.push(`本地复用 ${run.localCacheHits} 块`);
  if (run.networkCalls > 0) {
    const known = run.promptTokens > 0 && Number.isInteger(run.cachedTokens) &&
      run.cachedTokens >= 0 && run.cachedTokens <= run.promptTokens;
    parts.push(known ? `输入缓存 ${(100 * run.cachedTokens / run.promptTokens).toFixed(1)}%` : "输入缓存未知");
  }
  if (run.localNlp?.engine === "unavailable") parts.push("HanLP 不可用，已使用原文校验");
  else if (run.localNlp?.engine === "hanlp-portable-1.8.6") {
    const ordinary = Math.max(0, (run.localNlp.offered ?? 0) - (run.localNlp.uie?.offered ?? 0));
    parts.push("HanLP" + (run.localNlp.hit ? " 本地复用" : " 本地分析") +
      (ordinary ? " · 提供 " + ordinary + " 条候选" : ""));
  }
  if (run.localNlp?.uie?.state==="ready") parts.push(`UIE 候选 ${run.localNlp.uie.offered} 条`);
  if (run.localNlp?.uie?.state==="unavailable") parts.push("UIE 暂不可用，已走常规标注");
  if (run.localNlp?.uie?.state==="skippedSize") parts.push("文本超出 UIE 处理长度");
  if (run.mode === "local" && run.localNerCoverage?.state === "partial")
    parts.push("部分本地实体模型未完成，实体覆盖可能不全");
  if (run.restoredEntityLabels) parts.push(`本地核对实体类型 ${run.restoredEntityLabels} 处`);
  if (run.restoredEntityBlocks) parts.push(`本地补齐实体 ${run.restoredEntityBlocks} 块`);
  const skipped = Object.values(run.discardedClauseCandidates ?? {}).reduce((sum,n)=>sum+n,0);
  if (skipped) parts.push(`已排除 ${skipped} 条无法定位的关系或事件候选`);
  if (run.ignoredNoOpEdits) parts.push(`已过滤 ${run.ignoredNoOpEdits} 条无实质修改的建议`);
  if (run.cacheUnavailableChunks) parts.push(`缓存不可用 ${run.cacheUnavailableChunks} 块，未重复请求`);
  if (run.cacheWriteFailures) parts.push(`缓存写入失败 ${run.cacheWriteFailures} 块`);
  return parts.join(" · ");
}

/** POS depends on segmentation even when a job has no final response yet. */
export function effectiveAnnotationTasks(job) {
  const tasks = job?.response?.effectiveTasks?.length
    ? job.response.effectiveTasks : job?.request?.tasks || [];
  return [...new Set([...tasks, ...(tasks.includes("pos") ? ["segmentation"] : [])])];
}

/** Choose a one-off route. Never inherit consent, paid repairs, or another dialog's mode. */
export function makeRetryChoice(job, providers = [], preferredProvider) {
  const available = id => providers.some(item => item.id === id && id !== "local");
  return {
    mode: job?.request?.mode ?? "hybrid",
    provider: [job?.provider, preferredProvider, ...providers.map(item => item.id)].find(available) ?? "",
    remoteConsent: false, autoRepair: false,
  };
}

/** The current route affects disclosure, never the list of retained/failed layers. */
export function annotationRetryPlan(job, providers = [], choice = {}, verified = null) {
  if (!job) return null;
  const tasks = effectiveAnnotationTasks(job);
  const status = task => job.response?.layers?.[task]?.status;
  const complete = tasks.length && tasks.every(task => ["success", "failed"].includes(status(task)));
  const planned = Array.isArray(verified?.retained) && Array.isArray(verified?.pending)
    ? [...verified.retained, ...verified.pending] : [];
  const sourceTasks = effectiveAnnotationTasks({ request: job.request });
  const usable = verified?.jobId === job.id && verified.documentId === job.documentId &&
    verified.revisionId === job.revisionId && typeof verified.hasReceipt === "boolean" &&
    verified.pending?.length > 0 && (verified.hasReceipt || verified.retained?.length === 0) &&
    planned.length === sourceTasks.length && new Set(planned).size === sourceTasks.length &&
    planned.every(task => Object.hasOwn(taskNames, task) && sourceTasks.includes(task));
  const retained = usable ? verified.retained : complete ? tasks.filter(task => status(task) === "success") : [];
  const pending = usable ? verified.pending : tasks.filter(task => !retained.includes(task));
  const localOnly = (choice.mode ?? job.request?.mode) === "local" ||
    (pending.length === 1 && pending[0] === "paragraphs");
  const names = keys => keys.map(task => taskNames[task] || task).join("、");
  const details = [];
  if (usable || complete) {
    if (retained.length) details.push(`保留：${names(retained)}。`);
    if (pending.length) details.push(`重试：${names(pending)}。`);
    if (usable && !verified.hasReceipt && !localOnly) details.push("没有完整回执，可能重复计费。");
  } else {
    if (job.previousJobId) details.push("本次没有完整回执，将沿重试记录保留最近可核实的成功层；整条记录都没有回执时，才重新处理原任务所选层。");
    else details.push(`没有完整回执，重新处理：${names(pending) || "原任务所选图层"}。`);
    if (!localOnly) details.push("可能重复计费。");
  }
  const providerId = choice.provider ?? job.provider;
  const provider = providers.find(item => item.id === providerId)?.name || providerId;
  return {
    localOnly,
    verified: Boolean(usable),
    summary: `上次${stateNames[job.state] || "未完成"}。${details.join("")}`,
    destination: localOnly
      ? "本次只在本地处理，不调用远程模型。"
      : provider ? `如需远程调用，文本将发送至本次所选供应商「${provider}」，使用其当前配置。`
        : "请先选择本次补跑使用的模型供应商。",
  };
}

/** Ignore both success and failure from a preview that no longer owns the workspace. */
export function sameHistoryView(owner, current) {
  return Boolean(owner && current && owner.documentId === current.documentId &&
    owner.documentSequence === current.documentSequence && owner.historySequence === current.historySequence &&
    owner.editSession === current.editSession && owner.editorSession === current.editorSession);
}

/** Review receipts are draft-only and belong to one exact document revision. */
function matchingEntityReview(doc, job, { historical, canAnnotate }) {
  return Boolean(doc && job && !historical && !doc.archived && canAnnotate &&
    job.documentId === doc.id && job.revisionId === doc.currentRevisionId &&
    job.request?.text === doc.revision?.textBody && job.response?.layers?.ner?.status === "failed");
}

export function draftEntityReview(doc, job, options) {
  if (!matchingEntityReview(doc,job,options)) return null;
  const review=job.response.entityReview;
  return review?.rows?.length ? review : null;
}

export function independentLocalNerReview(doc,job,options) {
  if (!matchingEntityReview(doc,job,options) || job.request.mode!=="hybrid" ||
      job.response.execution?.mode!=="hybrid" || !["failed","partialFailure"].includes(job.state) ||
      job.response.revisionId!==doc.currentRevisionId || job.response.requestId!==job.request.requestId) return null;
  const r=job.response.independentLocalNer, model=job.response.entityReview;
  if (!model?.rows?.length || model.source || model.retainedFromPreviousAttempt || !(model.rejected>0) ||
      job.response.layers.ner.error?.code!=="sourceMismatch" || job.response.layers.ner.result!==null ||
      r?.source!=="local-independent" || r.revisionId!==doc.currentRevisionId ||
      typeof r.textHash!=="string" || r.textHash!==job.response.textHash ||
      !Array.isArray(r.rows) || !r.rows.length || r.rows.length>128) return null;
  const chars=Array.from(doc.revision.textBody);
  if(!r.rows.every(x=>x && typeof x.itemText==="string" && Object.hasOwn(entityNames,x.label) &&
    Number.isSafeInteger(x.start) && Number.isSafeInteger(x.end) && x.start>=0 && x.end>x.start &&
    x.end<=chars.length && chars.slice(x.start,x.end).join("")===x.itemText &&
    Number.isSafeInteger(x.occurrence) && x.occurrence>=0 && sourcePositions(doc.revision.textBody,x.itemText)[x.occurrence]===x.start))return null;
  return r;
}

export function draftFailedBlockEntities(doc,job,options) {
  if (!matchingEntityReview(doc,job,options) || (job.request?.mode ?? "hybrid") !== "hybrid" ||
      job.response.execution?.mode !== "hybrid") return [];
  const review=job.response.failedBlockEntityReview;
  return review?.source === "local-unreadable-block" && Array.isArray(review.rows) ? review.rows : [];
}

/** Strictly read-only preview, never merged into display layers or draft input. */
export function draftModelAssertions(doc,job,{historical,canAnnotate}) {
  if(!doc || !job || historical || doc.archived || !canAnnotate ||
      job.documentId!==doc.id || job.revisionId!==doc.currentRevisionId ||
      job.request?.mode!=="model" || job.response?.execution?.mode!=="model" ||
      job.request.text!==doc.revision?.textBody || !["failed","partialFailure"].includes(job.state)) return [];
  const review=job.response.modelAssertionReview;
  if(review?.source!=="model-exact-clause" || review.revisionId!==doc.currentRevisionId)return [];
  const chars=Array.from(job.request.text);
  const exact=row=>row && Number.isSafeInteger(row.start) && Number.isSafeInteger(row.end) &&
    row.start>=0 && row.end>row.start && row.end<=chars.length && chars.slice(row.start,row.end).join("")===row.itemText;
  return ["relations","events"].flatMap(task=>{
    const layer=job.response.layers?.[task], rows=review.tasks?.[task];
    if(layer?.status!=="failed" || layer.result!==null || !Array.isArray(rows) || rows.length>12)return [];
    return rows.filter(row=>exact(row) && exact(row.subject) && exact(row.object) && exact(row.citation) &&
      row.citation.start>=row.start && row.citation.end<=row.end &&
      row.subject.start>=row.citation.start && row.object.end<=row.citation.end && row.subject.end<row.object.start &&
      typeof row.label==="string").map(row=>({...row,task}));
  });
}

/** Reconstruct the exact options from this revision. A stale or inconsistent
 * receipt must not turn a repeated literal into a purported model selection. */
export function draftRoleOccurrenceOptions(doc, job, {historical, canAnnotate}) {
  const request = job?.request, response = job?.response, review = response?.roleOccurrenceReview;
  if (!review || !doc?.revision || historical || doc.archived || !canAnnotate ||
      !["failed", "partialFailure"].includes(job.state) || job.documentId !== doc.id ||
      job.revisionId !== doc.currentRevisionId || response.revisionId !== doc.currentRevisionId ||
      !request?.requestId || response.requestId !== request.requestId ||
      !["model", "hybrid"].includes(request.mode) || response.execution?.mode !== request.mode ||
      typeof request.text !== "string" || request.text !== doc.revision.textBody ||
      Object.keys(review).length !== 4 || review.source !== roleReviewSource ||
      review.revisionId !== doc.currentRevisionId || typeof review.textHash !== "string" ||
      review.textHash !== response.textHash || review.textHash !== doc.revision.textHash ||
      !review.tasks || typeof review.tasks !== "object" || Array.isArray(review.tasks) ||
      Object.keys(review.tasks).some(task => !["relations", "events"].includes(task))) return [];

  const options = [];
  for (const task of ["relations", "events"]) {
    if (!Object.hasOwn(review.tasks, task)) continue;
    const rows = review.tasks[task], layer = response.layers?.[task];
    const rejected = response.execution.assertionDiagnostics?.[task]?.rejected;
    if (!request.tasks?.includes(task) || layer?.status !== "failed" || layer.result !== null ||
        !Number.isSafeInteger(rejected) || rejected < 1 ||
        !Array.isArray(rows) || !rows.length || rows.length > roleReviewLimit) return [];
    for (const row of rows) {
      const count = layer.error?.issues?.[row?.reason];
      if (!Number.isSafeInteger(count) || count < 1 || !exactRoleOccurrenceReview(row, request.text, request.mode==="model" && task==="events",
            Array.isArray(request.tasks) && request.tasks.some(k=>k==="segmentation"||k==="pos") ? response.layers.segmentation : null)) return [];
      options.push({...row, task});
    }
  }
  return options;
}

/** Read-only local sentiment advice. Reconstruct every sentence boundary
 * using the same source split convention, including duplicate occurrences. */
export function draftLocalSentimentReview(doc,job,{historical,canAnnotate}){
  if(!doc||!job||historical||doc.archived||!canAnnotate||job.documentId!==doc.id||
      job.revisionId!==doc.currentRevisionId||job.response?.revisionId!==doc.currentRevisionId||
      job.request?.mode!=="local"||job.response.execution?.mode!=="local"||
      job.response.execution.networkCalls!==0||job.response.requestId!==job.request.requestId||
      job.request.text!==doc.revision?.textBody||!["failed","partialFailure"].includes(job.state))return null;
  const layer=job.response.layers?.sentiment,r=job.response.localSentimentReview;
  if(layer?.status!=="failed"||layer.result!==null||layer.error?.code!=="localNoEvidence"||
      !r||Object.keys(r).length!==4||r.source!=="local-sentence-review"||
      r.revisionId!==doc.currentRevisionId||r.textHash!==job.response.textHash||
      typeof r.textHash!=="string"||r.textHash!==doc.revision.textHash||
      !Array.isArray(r.rows)||!r.rows.length||r.rows.length>20)return null;
  const text=doc.revision.textBody,spans=[];let from=0;
  const append=end=>{
    const piece=text.slice(from,end),itemText=piece.trim();
    if(itemText){
      const offset=from+piece.length-piece.trimStart().length;
      const start=Array.from(text.slice(0,offset)).length;
      spans.push({itemText,start,end:start+Array.from(itemText).length,occurrence:sourcePositions(text,itemText).indexOf(start)});
    }from=end;
  };
  for(const boundary of text.matchAll(/[。！？!?\r\n]+[”’」』]*/gu))append(boundary.index+boundary[0].length);
  append(text.length);
  if(Array.from(text).length!==job.response.textLength||spans.length!==r.rows.length||
      !r.rows.every((row,i)=>row&&Object.keys(row).length===5&&
        [null,"POSITIVE","NEGATIVE","NEUTRAL"].includes(row.label)&&
        Object.entries(spans[i]).every(([key,value])=>row[key]===value)))return null;
  const suggested=r.rows.filter(row=>row.label!==null).length;
  return suggested?{rows:r.rows,suggested,unresolved:r.rows.length-suggested}:null;
}

export function reviewLocation(text,row) {
  if (!row || typeof row.itemText !== "string" || !Number.isSafeInteger(row.occurrence)) return null;
  const at=sourcePositions(text,row.itemText)[row.occurrence];
  if (at === undefined || at !== row.start || at+Array.from(row.itemText).length !== row.end) return null;
  return {start:at,end:row.end,text:row.itemText};
}

/** Jobs are newest first. Never reapply a candidate across revisions or over its saved result. */
export function chooseCandidate(doc, jobs, preferredId = null) {
  const snapshot = doc.snapshot;
  const savedAt = snapshot && Date.parse(snapshot.createdAt);
  if (snapshot && !Number.isFinite(savedAt)) return null;
  for (const job of jobs) {
    if (job.documentId !== doc.id || job.revisionId !== doc.currentRevisionId) continue;
    // An explicitly opened failure may have review rows; an interrupted job
    // may still be retried. Never choose either during implicit recovery.
    const selectedFailure = job.id === preferredId && !!preferredId &&
      (job.state === "failed" || job.state === "interrupted");
    if (!selectedFailure && !["success", "partialFailure", "queued", "running"].includes(job.state)) continue;
    if (snapshot && (job.id === snapshot.jobId || !(Date.parse(job.createdAt) > savedAt))) continue;
    return job;
  }
  return null;
}

/** Preserve newest-first ordering while limiting each lookup to this document's own jobs. */
export function indexDocumentStatus(rows, jobs) {
  const byDocument = new Map(rows.map(row => [row.id, []]));
  for (const job of jobs) byDocument.get(job.documentId)?.push(job);
  return new Map(rows.map(row => [row.id, documentStatus(row, byDocument.get(row.id))]));
}

export function documentStatus(doc, jobs) {
  if (doc.annotationState === "candidate") return "候选待保存";
  if (doc.annotationState === "saved" || doc.currentSnapshotId) return "已保存";
  const job = chooseCandidate(doc, jobs);
  if (!job || (doc.annotationState === "pending" && !["queued","running"].includes(job.state))) return "待标注";
  return ["queued", "running"].includes(job.state) ? "标注中" : "候选待保存";
}

/** A missing layer can be pending only while its automatic job is still active. */
export function extractionLayerState(layer, requested, jobState, task) {
  if (layer?.status === "success") {
    const attempt = layer.attempts?.at(-1);
    const suffix = layer.result?.producerKind === "automatic" && attempt?.provider === "local" &&
      attempt.model === "localRules" ? " · 本地规则" : "";
    if (suffix && task === "errors" && layer.result?.items?.length === 0)
      return { status: "success", description: "本地规则已检查，未检出疑似错字或重复录入。" };
    return { status: "success", description: `${layer.result?.items?.length ?? 0} 项` + suffix };
  }
  if (isLocalNoEvidence(layer))
    return { status: "noEvidence", description: localNoEvidenceReason(task, layer) };
  if (layer?.status === "failed")
    return { status: "failed", description: "该层未通过校验，可查看详情后重试。" };
  if (!requested || !jobState)
    return { status: "notRequested", description: "尚未选择此层" };
  if (jobState === "queued" || jobState === "running")
    return { status: "waiting", description: "等待真实结果" };
  return { status: "unavailable", description: `任务${stateNames[jobState] || "已结束"}，未收到该层结果。` };
}

/** A pending candidate owns its view; saved layers cannot masquerade as new inference progress. */
export function resolveDisplayLayers(
  historicalSnapshot,
  candidate,
  savedSnapshot,
) {
  if (historicalSnapshot) return historicalSnapshot.layers ?? {};
  if (candidate)
    return candidate.response?.layers ?? candidate.progress?.layers ?? {};
  return savedSnapshot?.layers ?? {};
}

export function sourcePositions(text, word) {
  if (!word) return [];
  const found = [];
  let offset = 0,
    previous = 0,
    codePoints = 0;
  while ((offset = text.indexOf(word, offset)) >= 0) {
    codePoints += Array.from(text.slice(previous, offset)).length;
    found.push(codePoints);
    previous = offset;
    offset += text.codePointAt(offset) > 0xffff ? 2 : 1;
  }
  return found;
}

/** Aggregate exact annotation occurrences, keeping every original item available for evidence navigation. */
export function frequencyGroups(items, groupBy = "term") {
  const groups = new Map();
  for (const item of items) {
    const key =
      groupBy === "label"
        ? item.label || "UNLABELLED"
        : JSON.stringify([item.itemText, item.label]);
    if (!groups.has(key))
      groups.set(key, {
        key,
        text: groupBy === "label" ? item.label || "未分类" : item.itemText,
        label: item.label,
        items: [],
        positions: new Map(),
        count: 0,
      });
    const group = groups.get(key);
    group.items.push(item);
    for (const span of item.spans || [])
      group.positions.set(`${span.start}:${span.end}`, { item, span });
    group.count = group.positions.size;
  }
  return [...groups.values()];
}

/** 视觉换行只由 paragraphs 层决定：段落边界即原文强边界（换行/句末）。
 * semantic 是弱边界，只在段落内部做片段高亮（.mark-semantic），并入换行会把句子切成半行。 */
export function visualBreaks(layers, enabledTasks = []) {
  if (!enabledTasks.includes("paragraphs")) return [];
  const starts = (layers?.paragraphs?.result?.items || [])
    .map((item) => item?.spans?.[0]?.start)
    .filter((start) => Number.isInteger(start) && start > 0);
  return [...new Set(starts)].sort((a, b) => a - b);
}

/** Sweep annotation boundaries once, instead of scanning every item for every text fragment. */
export function buildSegments(text, items, breaks = [], extraBoundaries = []) {
  const chars = Array.from(text),
    events = new Map(),
    boundaries = new Set([0, chars.length, ...breaks, ...extraBoundaries]);
  const event = (offset) => {
    if (!events.has(offset)) events.set(offset, { add: [], remove: [] });
    return events.get(offset);
  };
  for (const item of items)
    for (const span of item.spans || []) {
      if (span.start < 0 || span.end > chars.length || span.start >= span.end)
        continue;
      boundaries.add(span.start);
      boundaries.add(span.end);
      event(span.start).add.push(item);
      event(span.end).remove.push(item);
    }
  const points = [...boundaries]
      .filter((point) => point >= 0 && point <= chars.length)
      .sort((a, b) => a - b),
    active = new Map(),
    breakSet = new Set(breaks);
  return points.slice(0, -1).map((start, index) => {
    const end = points[index + 1],
      changes = events.get(start);
    for (const item of changes?.remove || []) {
      const count = active.get(item) - 1;
      if (count) active.set(item, count);
      else active.delete(item);
    }
    for (const item of changes?.add || [])
      active.set(item, (active.get(item) || 0) + 1);
    const matches = [...active.keys()];
    return {
      start,
      end,
      breakBefore: start > 0 && breakSet.has(start),
      text: chars.slice(start, end).join(""),
      matches,
      tokenStart: matches.some(item => item.task === "segmentation" && item.spans.some(span => span.start === start)),
      tokenEnd: matches.some(
        (item) =>
          item.task === "segmentation" &&
          item.spans.some((span) => span.end === end),
      ),
      classes: matches.map(
        (item) =>
          `mark-${item.task} ${item.task === "ner" ? "entity-" + item.label : ""} ${item.task === "pos" ? "pos-" + item.label : ""} ${item.task === "sentiment" ? "sentiment-" + item.label : ""}`,
      ),
    };
  });
}

// Only this view interprets pure-model POS failure codes. Never use free text
// from layer.error (or from an attempt) as the current diagnostic here.
const modelPosFailureGeneric = "词性未通过校验。";
const modelPosFailureCopy = new Map([
  ["invalidPos", "模型返回的词性标签未通过校验，可能不受支持或前后不一致。"],
  ["posCountMismatch", "词性标签数量与分词词数不一致。"],
  ["retainedSegmentationMismatch", "模型返回的词面或词界与当前分词结果对不上。"],
  ["posDependencyMismatch", "词性无法与本次分词结果逐项对应。"],
  ["tokenMismatch", "模型返回的分词与原文对不上，无法校验词性。"],
  ["incompleteTokens", "模型返回的分词没有覆盖完整原文，无法校验词性。"],
  ["missingTokens", "模型没有返回可核对的分词，无法校验词性。"],
  ["incompleteCompletion", "模型没有完整返回结果，无法校验词性。"],
  ["providerTimeout", "等待模型响应超时，未收到可校验的词性结果。"],
  ["invalidJson", "模型返回的 JSON 无法解析，无法校验词性。"],
  ["emptyCompletion", "模型没有返回内容，无法校验词性。"],
  ["invalidProviderResponse", "模型服务返回的格式不符合要求，无法校验词性。"],
  ["providerRateLimited", "供应商限流，已暂停后续请求。"],
  ["providerAuthentication", "供应商认证未通过，请先核对配置。"],
  ["providerRefusal", "模型拒绝返回标注，未得到可校验的词性结果。"],
  ["providerUnavailable", "模型服务不可用，未得到可校验的词性结果。"],
  ["providerHttpError", "模型服务请求失败，未得到可校验的词性结果。"],
]);

export function modelPosFailureReason(document, job, historical = false) {
  const request = job?.request, response = job?.response, layer = response?.layers?.pos;
  if (request?.mode !== "model" || response?.execution?.mode !== "model" || layer?.status !== "failed")
    return null;
  const revisionId = document?.currentRevisionId;
  if (historical || !revisionId || !job.id || job.previousJobId === job.id ||
      job.documentId !== document.id || job.revisionId !== revisionId ||
      request.revisionId !== revisionId || response.revisionId !== revisionId ||
      typeof document.revision?.textBody !== "string" || request.text !== document.revision.textBody ||
      !request.requestId || response.requestId !== request.requestId ||
      (!job.previousJobId && job.id !== request.requestId) ||
      !["partialFailure", "failed"].includes(job.state) || job.state !== response.status ||
      !Array.isArray(request.tasks) || !request.tasks.includes("pos") ||
      !Array.isArray(response.effectiveTasks) || !response.effectiveTasks.includes("pos") ||
      layer.result !== null) return modelPosFailureGeneric;
  // The stored terminal job owns the receipt. A linked retry keeps the original
  // agent requestId, but appends its own layer attempt last.
  const attempts = layer.attempts;
  const last = Array.isArray(attempts) ? attempts.at(-1) : null;
  const code = layer.error?.code;
  if (typeof code !== "string" || typeof last?.attemptId !== "string" || !last.attemptId ||
      attempts.filter(attempt => attempt?.attemptId === last.attemptId).length !== 1 ||
      last.status !== "failed" || last.error?.code !== code ||
      typeof job.provider !== "string" || !job.provider || job.provider === "local" ||
      last.provider !== job.provider) return modelPosFailureGeneric;
  if (code === "dependencyFailed") {
    const segmentation = response.layers?.segmentation;
    return segmentation?.status === "failed" && segmentation.result === null
      ? "分词未通过，本次词性无法与分词逐项对应。" : modelPosFailureGeneric;
  }
  return modelPosFailureCopy.get(code) ?? modelPosFailureGeneric;
}
