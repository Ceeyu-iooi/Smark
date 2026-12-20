import { stateNames, taskNames } from "./api.js";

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
export const localNoEvidenceReason = task => localReasons.get(task) ?? localNoEvidenceMessage;
export const isLocalNoEvidence = layer => layer?.status === "failed" && layer.error?.code === "localNoEvidence";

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
  if (run.restoredEntityLabels) parts.push(`本地核对实体类型 ${run.restoredEntityLabels} 处`);
  if (run.restoredEntityBlocks) parts.push(`本地补齐实体 ${run.restoredEntityBlocks} 块`);
  const skipped = Object.values(run.discardedClauseCandidates ?? {}).reduce((sum,n)=>sum+n,0);
  if (skipped) parts.push(`已排除 ${skipped} 条无法定位的关系或事件候选`);
  if (run.ignoredNoOpEdits) parts.push(`已过滤 ${run.ignoredNoOpEdits} 条无实质修改的建议`);
  if (run.cacheWriteFailures) parts.push(`缓存写入失败 ${run.cacheWriteFailures} 块`);
  return parts.join(" · ");
}

/** POS depends on segmentation even when a job has no final response yet. */
export function effectiveAnnotationTasks(job) {
  const tasks = job?.response?.effectiveTasks?.length
    ? job.response.effectiveTasks : job?.request?.tasks || [];
  return [...new Set([...tasks, ...(tasks.includes("pos") ? ["segmentation"] : [])])];
}

/** A retry keeps completed layers and uses the original provider's current configuration. */
export function annotationRetryPlan(job, providers = []) {
  if (!job) return null;
  const tasks = effectiveAnnotationTasks(job);
  const status = task => job.response?.layers?.[task]?.status;
  const complete = tasks.length && tasks.every(task => ["success", "failed"].includes(status(task)));
  const retained = complete ? tasks.filter(task => status(task) === "success") : [];
  const pending = tasks.filter(task => !retained.includes(task));
  const localOnly = job.request?.mode === "local" || (pending.length === 1 && pending[0] === "paragraphs");
  const names = keys => keys.map(task => taskNames[task] || task).join("、");
  const details = [];
  if (!complete) {
    details.push(`没有完整回执，重新处理：${names(pending) || "原任务所选图层"}。`);
    if (!localOnly) details.push("可能重复计费。");
  } else {
    if (retained.length) details.push(`保留：${names(retained)}。`);
    if (pending.length) details.push(`重试：${names(pending)}。`);
  }
  const provider = providers.find(item => item.id === job.provider)?.name || job.provider;
  return {
    localOnly,
    summary: `上次${stateNames[job.state] || "未完成"}。${details.join("")}`,
    destination: localOnly
      ? "本次只在本地处理，不调用远程模型。"
      : `如需远程调用，文本将发送至原任务供应商「${provider || "名称未知"}」，使用其当前配置。`,
  };
}

/** Ignore both success and failure from a preview that no longer owns the workspace. */
export function sameHistoryView(owner, current) {
  return Boolean(owner && current && owner.documentId === current.documentId &&
    owner.documentSequence === current.documentSequence && owner.historySequence === current.historySequence &&
    owner.editSession === current.editSession && owner.editorSession === current.editorSession);
}

/** Jobs are newest first. Never reapply a candidate across revisions or over its saved result. */
export function chooseCandidate(doc, jobs, preferredId = null) {
  const snapshot = doc.snapshot;
  const savedAt = snapshot && Date.parse(snapshot.createdAt);
  if (snapshot && !Number.isFinite(savedAt)) return null;
  for (const job of jobs) {
    if (job.documentId !== doc.id || job.revisionId !== doc.currentRevisionId) continue;
    // A failed NER-only job can have usable draft rows. Restore it only
    // when explicitly opened, never in place of a newer usable candidate.
    const selectedFailure = preferredId && job.id === preferredId && job.state === "failed";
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
  if (doc.currentSnapshotId) return "已保存";
  const job = chooseCandidate(doc, jobs);
  if (!job) return "待标注";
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
    return { status: "noEvidence", description: localNoEvidenceReason(task) };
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
