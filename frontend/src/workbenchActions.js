// The button stays operable. Only an explicit write action can reach the API;
// unchanged, read-only and in-flight states have different feedback.
const notice = (text) => ({ kind: "notice", text });
export const alreadySaved = "已保存，无需重复提交。";

// Undo may reinsert POS or role keys in a different order. Match the
// annotation contract: object key order is immaterial, array order is not.
export function draftSignature(layers) {
  return JSON.stringify(layers, (_, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
}

export function saveAction({
  document, historical, sourceEditing, sourceConflict, editing, draftCount,
  conflictReviewed, candidate, completedLayers, busy,
}) {
  if (busy) return notice("正在保存，请稍候。");
  if (!document || historical || document.archived) return notice("当前版本只读，无法保存。");
  if (sourceEditing) {
    if (document.permissions?.editSource === false) return notice("没有修改原文的权限。");
    if (sourceConflict) return notice("请先载入最新版本，核对原文后再保存。");
    return { kind: "source" };
  }
  if (!editing && !candidate)
    return notice(document.currentSnapshotId || document.currentRevisionId ? alreadySaved : "没有需要保存的修改。");
  if (document.permissions?.annotate === false) return notice("没有保存标注的权限。");
  if (!conflictReviewed) return notice("请先核对最新版本，再保存标注。");
  if (editing)
    return draftCount ? { kind: "manual" } : notice("还没有可保存的标注，请先添加条目。");
  if (!candidate.id || candidate.documentId !== document.id || candidate.revisionId !== document.currentRevisionId)
    return notice("候选与当前原文不匹配，请重新打开文本。");
  if (candidate.id === document.snapshot?.jobId)
    return notice(document.snapshot.producerKind === "manual" ? "这份候选已保存为人工校对版本。" : alreadySaved);
  if (["queued", "running"].includes(candidate.state)) return notice("标注尚未完成，请稍后再保存。");
  if (!["success", "partialFailure"].includes(candidate.state) || !(completedLayers > 0) || !candidate.response?.layers)
    return notice("当前候选没有可保存的结果。");
  return { kind: "candidate" };
}
