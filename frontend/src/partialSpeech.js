import {checkSentenceGaps} from "../../agent/modelSentenceGaps.js";
import { sourcePositions } from "./annotationPresentation.js";
import { rawFromLayers } from "./manualDraft.js";

export const speechLabels = {
  intent: ["INFORM", "REQUEST", "QUESTION", "COMMAND", "PROMISE", "OTHER"],
  sentiment: ["POSITIVE", "NEGATIVE", "NEUTRAL"],
};

// Mirror the source sentence boundaries using code points; character offsets
// never refer to UTF-16 positions in the UI, even when a quote contains emoji.
function sourceRows(text) {
  const rows = new Map(), positions = new Map();
  let from = 0, cursor = 0;
  const append = end => {
    const slice = text.slice(from, end), word = slice.trim();
    if (word) {
      const start = cursor + Array.from(slice.slice(0, slice.length - slice.trimStart().length)).length;
      const stop = start + Array.from(word).length;
      if (!positions.has(word)) positions.set(word, new Map(sourcePositions(text, word).map((n, i) => [n, i])));
      rows.set(start, {itemText: word, start, end: stop, occurrence: positions.get(word).get(start)});
    }
    cursor += Array.from(slice).length;
    from = end;
  };
  for (const match of text.matchAll(/[。！？!?\r\n]+[”’」』]*/gu)) append(match.index + match[0].length);
  append(text.length);
  return rows;
}

/** Separate from response.layers: these proposals never become auto-success,
 * export data or saved rows just because the receipt was read. */
export function partialSpeechReviews(doc,job,access) {
  return sentenceReviews(doc,job,access,false);
}

// Explicitly separate from manual drafts, saved snapshots and export data.
export function modelSentenceReviews(doc,job,access) {
  return Object.values(sentenceReviews(doc,job,access,true));
}
function sentenceReviews(doc, job, {historical, canAnnotate}, readOnlyModel) {
  const q = job?.request, resp = job?.response;
  const note = readOnlyModel ? resp?.modelSentenceReview : resp?.partialSpeechReview;
  if(readOnlyModel && (q?.mode!=="model" || resp?.editableDraft || resp?.partialSpeechReview ||
      resp?.status!==job?.state || resp?.offsetUnit!=="unicodeCodePoint")) return {};
  const rev = doc?.currentRevisionId, text = doc?.revision?.textBody, hash = doc?.revision?.textHash;
  if (!doc || doc.archived || historical || !canAnnotate || !rev || !doc.id || typeof text !== "string" ||
      !["failed", "partialFailure"].includes(job?.state) || job.documentId !== doc.id ||
      job.revisionId !== rev || resp?.revisionId !== rev || q?.text !== text || q.revisionId !== rev ||
      typeof q.requestId !== "string" || !q.requestId || q.requestId !== resp.requestId ||
      (!readOnlyModel && !["local", "hybrid"].includes(q.mode)) || q.mode !== resp.execution?.mode ||
      (q.mode === "local" && resp.execution.networkCalls !== 0) ||
      !note || note.revisionId !== rev || typeof hash !== "string" || !hash || hash !== note.textHash ||
      hash !== resp.textHash || resp.textLength !== Array.from(text).length ||
      !Array.isArray(q.tasks) || !note.tasks || typeof note.tasks !== "object" || Array.isArray(note.tasks)) return {};
  const expected = sourceRows(text), reviews = {};
  for (const task of Object.keys(speechLabels)) {
    const part = note.tasks[task], layer = resp.layers?.[task];
    if (!part || !q.tasks.includes(task) || layer?.status !== "failed" || layer.result !== null ||
        !(q.mode === "local" ? ["local"] : ["local", "model", "hybrid"]).includes(part.source) ||
        !Array.isArray(part.items) || !part.items.length || !Array.isArray(part.missing) ||
        (readOnlyModel && (part.source!=="model"||!part.missing.length)) ||
        expected.size !== part.items.length + part.missing.length) continue;
    const claims = new Map(), ids = new Set();
    const mark = (span, item) => {
      const origin = expected.get(span?.start);
      if (!origin || !Number.isSafeInteger(origin.occurrence) || origin.end !== span.end || claims.has(origin.start)) return false;
      if (item && (item.itemText !== origin.itemText || span.surfaceText !== origin.itemText ||
          !speechLabels[task].includes(item.label) || typeof item.itemId !== "string" || !item.itemId ||
          ids.has(item.itemId))) return false;
      if (item) ids.add(item.itemId);
      claims.set(origin.start, {...origin, label: item?.label ?? null});
      return true;
    };
    if (!part.items.every(item => item && Array.isArray(item.spans) && item.spans.length === 1 && mark(item.spans[0], item)) ||
        !part.missing.every(span => mark(span, null))) continue;
    const rows = [...expected.keys()].map(start => claims.get(start));
    const review = {task, rows, source: part.source, covered: part.items.length, missing: part.missing.length, total: rows.length};
    const gaps = readOnlyModel && resp.execution.modelSentenceGaps?.[task];
    if (gaps && checkSentenceGaps(text,part.missing,gaps,sourcePositions)) {
      const absent = gaps.filter(g=>g.code==="missingField").length, conflict = gaps.length-absent;
      const counts = [absent && (absent+" 句所在分块未返回"+(task==="intent"?"意图":"情感")+"字段"),conflict && (conflict+" 句的出现序号与原文冲突")];
      review.explanation = counts.filter(Boolean).join("，")+"。另有 "+part.items.length+" 句可逐句核对";
      for (const gap of gaps) {
        const row = claims.get(gap.start);
        row.gap = gap.code==="missingField" ? "这一块的回包缺少本层字段" :
          "本块中原句在第 "+(gap.expected+1)+" 处，回包指向第 "+(gap.returned+1)+" 处";
      }
    }
    reviews[task] = review;
  }
  return reviews;
}

/** Start a manual draft without discarding saved layers or replacing a
 * successful current candidate. Differing versions require manual choice. */
export function partialDraftBase(doc, job, task) {
  const saved = doc.snapshot;
  if (saved && saved.revisionId !== doc.currentRevisionId) return null;
  const base = rawFromLayers(saved?.layers || {}, doc.revision.textBody);
  const fresh = rawFromLayers(job.response.layers, doc.revision.textBody);
  if (Object.hasOwn(base, task) || Object.hasOwn(fresh, task)) return null;
  for (const [key, rows] of Object.entries(fresh)) {
    if (Object.hasOwn(base, key) && JSON.stringify(base[key]) !== JSON.stringify(rows)) return null;
    base[key] = rows;
  }
  return base;
}

export const speechDraftItems = review => review.rows.filter(x => x.label !== null)
  .map(({itemText, occurrence, label}) => ({itemText, occurrence, label}));

/** Mark gaps dynamically after manual additions, relabels and undo/redo.
 * An unknown sentence is never defaulted to OTHER or NEUTRAL. */
export function speechDraftCoverage(review, draft) {
  const rowsByText = new Map();
  for (const item of draft) {
    if (!speechLabels[review.task].includes(item.label)) continue;
    if (!rowsByText.has(item.itemText)) rowsByText.set(item.itemText, new Map());
    rowsByText.get(item.itemText).set(item.occurrence ?? 0, item.label);
  }
  const rows = review.rows.map(row => ({...row, label: rowsByText.get(row.itemText)?.get(row.occurrence) ?? null}));
  const missing = rows.filter(row => row.label === null).length;
  return {...review, rows, covered: rows.length - missing, missing};
}
