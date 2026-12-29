/** A ready empty stage is evidence that a scan ran; unavailable is not. */
export function hanlpStageUsable(nlp, field) {
  if (nlp?.engine !== "hanlp-portable-1.8.6") return false;
  // Older receipts and in-process integrations have no per-stage status.
  if (nlp.stages === undefined) return true;
  return nlp.stages?.[field] === "ready" && Array.isArray(nlp[field]);
}

/** Only exact usable Java entity evidence, including a legitimately empty scan. */
export function hanlpRows(nlp) {
  return hanlpStageUsable(nlp,"rows") && Array.isArray(nlp.rows) ? nlp.rows : undefined;
}
