import { structuralSentence } from "./speechStructure.js";
import { sourceSentenceRanges } from "./grounding.js";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {exactLocalSentimentReview} from "./localSentimentReview.js";
import {exactEditableDraft} from "./editableDraft.js";
import {exactPartialSpeechReview,exactModelSentenceReview} from "./partialSpeechReview.js";
import { exactRoleOccurrenceReview, compareRoleOccurrenceReview, roleReviewSource, roleReviewLimit } from "./roleOccurrenceReview.js";
import { exactAssertionReview, compareAssertionReview, assertionReviewLimit,
  assertionReviewSource } from "./modelAssertionReview.js";

export const taskTypes = [
  "segmentation",
  "keywords",
  "pos",
  "ner",
  "paragraphs",
  "relations",
  "events",
  "sentiment",
  "intent",
  "semantic",
  "errors",
];
export const maxKeywordCount = 10;
export const posLabels = [
  "ADJ",
  "ADP",
  "ADV",
  "AUX",
  "CCONJ",
  "DET",
  "INTJ",
  "NOUN",
  "NUM",
  "PART",
  "PRON",
  "PROPN",
  "PUNCT",
  "SCONJ",
  "SYM",
  "VERB",
  "X",
];
export const entityLabels = [
  "PERSON",
  "LOCATION",
  "ORGANIZATION",
  "TIME",
  "MONEY",
  "ROLE", "NATIONALITY", "QUANTITY", "RATIO", "MEASURE", "PRODUCT", "TECHNOLOGY", "WORK", "DOCUMENT", "NAMED_EVENT", "REGULATION", "IDENTIFIER", "CONTACT", "NETWORK",
];
export const labels = {
  ner: entityLabels,
  pos: posLabels,
  sentiment: ["POSITIVE", "NEGATIVE", "NEUTRAL"],
  intent: ["INFORM", "REQUEST", "QUESTION", "COMMAND", "PROMISE", "OTHER"],
  semantic: ["TOPIC", "LIST_ITEM", "EXPLANATION", "CONCLUSION", "OTHER"],
  errors: ["GRAMMAR", "WORD_CHOICE", "TYPO", "PUNCTUATION"],
};
export const hash = (value) => createHash("sha256").update(value).digest("hex");
/** Sentence and semantic automatic layers must cover the source, not silently succeed empty. */
export function validateCoverage(task, items, text, localSpeech = false) {
  if (!["sentiment", "intent", "semantic"].includes(task)) return;
  const chars = Array.from(text),
    covered = new Uint8Array(chars.length);
  let previousEnd = 0;
  for (const item of items)
    for (const range of item.spans) {
      requireValue(range.start >= previousEnd, "overlappingOrderedLayer");
      previousEnd = range.end;
      covered.fill(1, range.start, range.end);
    }
  if (localSpeech && task !== "semantic" && items.length) {
    for (const {start, end, itemText} of sourceSentenceRanges(text)) {
      if (structuralSentence(itemText) && !covered.subarray(start, end).some(Boolean))
        covered.fill(1, start, end);
    }
  }
  requireValue(
    chars.every((char, index) => /\s/u.test(char) || covered[index]),
    "incompleteLayer",
    `${task} 未覆盖完整原文。`,
  );
}
export function requireValue(
  condition,
  code = "invalidAnnotation",
  message = "标注数据不符合契约。",
) {
  if (!condition) throw Object.assign(new Error(message), { code });
}
export function positions(text, word) {
  if (typeof word !== "string" || !word.isWellFormed()) return [];
  const found = [];
  if (!word.length) return found;
  // String#indexOf is linear in the native runtime; convert only matched UTF-16 boundaries.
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
export function span(text, start, end) {
  return spanFromChars(Array.from(text), start, end);
}
function spanFromChars(chars, start, end) {
  requireValue(
    Number.isInteger(start) &&
      Number.isInteger(end) &&
      start >= 0 &&
      start < end &&
      end <= chars.length,
    "invalidSpan",
  );
  return { start, end, surfaceText: chars.slice(start, end).join("") };
}
// Bound the per-conversion index. No source text survives its request.
function occurrenceLookup(text) {
  const cache = new Map();
  let entries = 0;
  return word => {
    if (cache.has(word)) return cache.get(word);
    const starts = positions(text, word);
    if (entries + starts.length <= 40000 && cache.size < 10000) {
      cache.set(word, starts);
      entries += starts.length;
    }
    return starts;
  };
}
function sourceItem(chars, lookup, raw, task) {
  requireValue(
    raw &&
      typeof raw === "object" &&
      typeof raw.itemText === "string" &&
      raw.itemText.isWellFormed() &&
      raw.itemText.trim(),
    "invalidItem",
  );
  const starts = lookup(raw.itemText);
  requireValue(starts.length, "sourceMismatch", "标注证据未逐字出现在原文中。");
  const occurrence = raw.occurrence ?? 0;
  requireValue(
    Number.isInteger(occurrence) &&
      occurrence >= 0 &&
      occurrence < starts.length,
    "invalidOccurrence",
  );
  const selected = task === "keywords" ? starts : [starts[occurrence]];
  const wordLength = Array.from(raw.itemText).length;
  const item = {
    itemId: randomUUID(),
    itemText: raw.itemText,
    spans: selected.map((start) =>
      spanFromChars(chars, start, start + wordLength),
    ),
  };
  if (task !== "keywords" && task !== "paragraphs") {
    requireValue(
      typeof raw.label === "string" &&
        raw.label.length > 0 &&
        raw.label.length <= 80,
      "invalidLabel",
    );
    if (labels[task])
      requireValue(labels[task].includes(raw.label), "invalidLabel");
    item.label = raw.label;
  }
  return item;
}
function sourceRole(chars, lookup, value, evidence) {
  const itemText = typeof value === "string" ? value : value?.itemText;
  requireValue(typeof itemText === "string" && itemText.trim() && itemText.isWellFormed(), "invalidItem");
  const starts = lookup(itemText);
  requireValue(starts.length, "sourceMismatch", "标注证据未逐字出现在原文中。");
  const size = Array.from(itemText).length;
  let selected;
  if (typeof value === "object" && value !== null) {
    requireValue(
      Array.isArray(value.occurrences) &&
        value.occurrences.length > 0 &&
        new Set(value.occurrences).size === value.occurrences.length,
      "invalidRoleOccurrence",
    );
    selected = value.occurrences.map((index) => {
      requireValue(
        Number.isInteger(index) && index >= 0 && index < starts.length,
        "invalidRoleOccurrence",
      );
      return starts[index];
    });
  } else {
    selected = starts.length === 1 ? starts :
      starts.filter(start => start >= evidence.start && start + size <= evidence.end);
    requireValue(selected.length, "ambiguousRole", "角色有多处出现，请明确原文位置。");
  }
  return { itemId: randomUUID(), itemText, spans: selected.map(start => spanFromChars(chars, start, start + size)) };
}
export function convertItems(task, raw, text, tokens = []) {
  requireValue(
    taskTypes.includes(task) && Array.isArray(raw) && raw.length <= 20000,
    "invalidItems",
  );
  const chars = Array.from(text);
  let cursor = 0;
  if (task === "segmentation") {
    const result = [];
    for (const value of raw) {
      const word = value.itemText;
      requireValue(
        typeof word === "string" && word.length && !/\s/u.test(word),
        "invalidToken",
      );
      // The provider may group punctuation with a token; split deterministically without changing text.
      const pieces = word.match(/[^\p{P}]+|\p{P}/gu) || [];
      for (const piece of pieces) {
        while (cursor < chars.length && /\s/u.test(chars[cursor])) cursor++;
        const end = cursor + Array.from(piece).length;
        requireValue(
          chars.slice(cursor, end).join("") === piece,
          "tokenMismatch",
          "分词顺序或词面与原文不符。",
        );
        result.push({
          itemId: randomUUID(),
          itemText: piece,
          spans: [spanFromChars(chars, cursor, end)],
        });
        cursor = end;
      }
    }
    requireValue(
      chars.slice(cursor).every((char) => /\s/u.test(char)),
      "incompleteTokens",
      "分词未覆盖完整原文。",
    );
    return result;
  }
  if (task === "pos") {
    requireValue(
      raw.length === tokens.length,
      "posCountMismatch",
      "词性必须逐项对应分词。",
    );
    return raw.map((value, index) => {
      requireValue(
        value.tokenIndex === index && posLabels.includes(value.label),
        "invalidPos",
      );
      return {
        ...tokens[index],
        itemId: randomUUID(),
        tokenItemId: tokens[index].itemId,
        label: value.label,
      };
    });
  }
  if (task === "paragraphs") {
    const items = raw.map((value) => {
      requireValue(
        typeof value.itemText === "string" && value.itemText.length,
        "invalidParagraph",
      );
      const end = cursor + Array.from(value.itemText).length;
      requireValue(
        chars.slice(cursor, end).join("") === value.itemText,
        "paragraphMismatch",
      );
      const item = {
        itemId: randomUUID(),
        itemText: value.itemText,
        spans: [spanFromChars(chars, cursor, end)],
      };
      cursor = end;
      return item;
    });
    requireValue(
      cursor === chars.length,
      "incompleteParagraphs",
      "分段必须无损覆盖原文。",
    );
    return items;
  }
  requireValue(task !== "keywords" || raw.length <= maxKeywordCount, "tooManyKeywords");
  const lookup = occurrenceLookup(text);
  const seen = new Set();
  return raw.map((value, index) => {
    const item = sourceItem(chars, lookup, value, task);
    const identity = JSON.stringify([
      item.itemText,
      item.label,
      item.spans,
      value.subject,
      value.object,
      value.roles,
    ]);
    requireValue(!seen.has(identity), "duplicateItem");
    seen.add(identity);
    if (task === "keywords") item.rank = index + 1;
    if (task === "relations") {
      for (const role of ["subject", "object"])
        item[role] = sourceRole(chars, lookup, value[role], item.spans[0]);
    }
    if (task === "events") {
      requireValue(
        value.roles &&
          typeof value.roles === "object" &&
          !Array.isArray(value.roles),
        "invalidRoles",
      );
      item.roles = {};
      for (const [role, entries] of Object.entries(value.roles)) {
        requireValue(
          ["subject", "object", "time", "location", "cause", "result"].includes(
            role,
          ) &&
            Array.isArray(entries) &&
            entries.length <= 20,
          "invalidRole",
        );
        item.roles[role] = entries.map((entry) =>
          sourceRole(chars, lookup, entry, item.spans[0]),
        );
      }
    }
    if (task === "errors") {
      requireValue(
        typeof value.suggestion === "string" &&
          value.suggestion.length <= 1000 &&
          typeof value.explanation === "string" &&
          value.explanation.length <= 1000,
        "invalidCorrection",
      );
      item.suggestion = value.suggestion;
      item.explanation = value.explanation;
    }
    return item;
  });
}
export function validateRequest(request) {
  requireValue(
    request &&
      typeof request.requestId === "string" &&
      request.requestId.length > 0 &&
      typeof request.revisionId === "string" &&
      request.revisionId.length > 0,
    "invalidIdentity",
  );
  requireValue(
    typeof request.text === "string" &&
      request.text.trim() &&
      Array.from(request.text).length <= 10000 &&
      !/[\uD800-\uDFFF]/u.test(
        request.text.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ""),
      ),
    "invalidText",
  );
  requireValue(
    Array.isArray(request.tasks) &&
      request.tasks.length &&
      new Set(request.tasks).size === request.tasks.length &&
      request.tasks.every((task) => taskTypes.includes(task)),
    "invalidTasks",
  );
  const requestedTasks = taskTypes.filter((task) =>
      request.tasks.includes(task),
    ),
    effectiveTasks = taskTypes.filter(
      (task) =>
        requestedTasks.includes(task) ||
        (task === "segmentation" && requestedTasks.includes("pos")),
    );
  return { requestedTasks, effectiveTasks };
}
export function toRaw(task, items, text, tokens = []) {
  const lookup = occurrenceLookup(text);
  return items.map((item, index) => {
    if (task === "pos") return { tokenIndex: index, label: item.label };
    const result = { itemText: item.itemText };
    if (item.label) result.label = item.label;
    if (!["keywords", "paragraphs", "segmentation"].includes(task))
      result.occurrence = lookup(item.itemText).indexOf(
        item.spans[0].start,
      );
    if (task === "relations")
      for (const role of ["subject", "object"])
        result[role] = {
          itemText: item[role].itemText,
          occurrences: item[role].spans.map((span) =>
            lookup(item[role].itemText).indexOf(span.start),
          ),
        };
    if (task === "events")
      result.roles = Object.fromEntries(
        Object.entries(item.roles || {}).map(([role, entries]) => [
          role,
          entries.map((entry) => ({
            itemText: entry.itemText,
            occurrences: entry.spans.map((span) =>
              lookup(entry.itemText).indexOf(span.start),
            ),
          })),
        ]),
      );
    if (task === "errors") {
      result.suggestion = item.suggestion;
      result.explanation = item.explanation;
    }
    return result;
  });
}
/** Rebuild all spans and identities, then compare trusted data, including dependent references. */
export function validateResponse(request, response) {
  const { requestedTasks, effectiveTasks } = validateRequest(request);
  requireValue(
    response &&
      ["1.0.0", "1.1.0"].includes(response.contractVersion) &&
      response.requestId === request.requestId &&
      response.revisionId === request.revisionId &&
      response.textHash === hash(request.text) &&
      response.textLength === Array.from(request.text).length &&
      response.offsetUnit === "unicodeCodePoint",
    "incompatibleRetry",
  );
  requireValue(
    JSON.stringify(response.requestedTasks) ===
      JSON.stringify(requestedTasks) &&
      JSON.stringify(response.effectiveTasks) ===
        JSON.stringify(effectiveTasks),
    "incompatibleRetry",
  );
  const ids = new Set();
  for (const task of taskTypes) {
    const layer = response.layers?.[task];
    if (!effectiveTasks.includes(task)) {
      requireValue(!layer || layer.status === "notRequested", "invalidLayer");
      continue;
    }
    requireValue(
      layer &&
        ["success", "failed"].includes(layer.status) &&
        layer.taskType === task,
      "invalidLayer",
    );
    if (layer.status === "failed") {
      requireValue(
        layer.result === null && layer.error?.code,
        "invalidFailedLayer",
      );
      continue;
    }
    const result = layer.result;
    requireValue(
      result?.revisionId === request.revisionId &&
        Array.isArray(result.items) &&
        result.producerKind === "automatic" &&
        typeof result.resultId === "string" &&
        !ids.has(result.resultId),
      "invalidResult",
    );
    ids.add(result.resultId);
    const tokens = response.layers.segmentation?.result?.items || [];
    requireValue(
      task !== "pos" ||
        (response.layers.segmentation.status === "success" &&
          result.dependencyResultId ===
            response.layers.segmentation.result.resultId),
      "invalidDependency",
    );
    const rebuilt = convertItems(
      task,
      toRaw(task, result.items, request.text, tokens),
      request.text,
      tokens,
    );
    // Cross-mode retries carry successful layers forward unchanged. Use
    // their own provenance rather than the mode of the most recent retry.
    const attempt = Array.isArray(layer.attempts) && layer.attempts.at(-1);
    if (attempt?.model === "groundedSubset" && attempt.provider === "local" &&
        ["sentiment","intent","semantic"].includes(task)) {
      const previous = layer.attempts.at(-2);
      requireValue(attempt.status === "success" && previous?.status === "failed" &&
        (rebuilt.length ? ["local","hybrid","model"].includes(attempt.source) :
          attempt.source==="abstained" && previous.provider==="local" && previous.error?.code==="localNoEvidence"),
        "invalidSubset");
      // Keep exact unit boundaries, ordering and non-overlap even with gaps.
      const sentences = task === "semantic" ? null :
        new Set(sourceSentenceRanges(request.text).map(({start,end})=>start+":"+end));
      let end = 0;
      for (const item of rebuilt) {
        const span = item.spans[0];
        requireValue(item.spans.length===1 && span.start>=end &&
          (!sentences || sentences.has(span.start+":"+span.end)), "invalidSubsetSpan");
        end = span.end;
      }
    } else validateCoverage(task, rebuilt, request.text,
      request.mode === "local" || (attempt?.provider === "local" && attempt.model === "localRules" && attempt.status === "success"));
    for (let i = 0; i < rebuilt.length; i++) {
      const item = result.items[i];
      requireValue(
        typeof item.itemId === "string" && !ids.has(item.itemId),
        "duplicateIdentity",
      );
      ids.add(item.itemId);
      requireValue(
        isDeepStrictEqual(item.spans, rebuilt[i].spans) &&
          item.itemText === rebuilt[i].itemText &&
          item.label === rebuilt[i].label,
        "invalidSavedSpan",
      );
      if (task === "pos")
        requireValue(
          item.tokenItemId === tokens[i].itemId,
          "invalidDependency",
        );
      if (task === "keywords") requireValue(item.rank === i + 1, "invalidRank");
      if (task === "relations")
        for (const role of ["subject", "object"])
          requireValue(
            isDeepStrictEqual(item[role].spans, rebuilt[i][role].spans),
            "invalidRoleSpan",
          );
      if (task === "events")
        for (const role of Object.keys(rebuilt[i].roles))
          requireValue(
            isDeepStrictEqual(
              item.roles[role].map((e) => e.spans),
              rebuilt[i].roles[role].map((e) => e.spans),
            ),
            "invalidRoleSpan",
          );
    }
  }
  // A completed local layer may carry a separately failed remote-only
  // attempt only under the explicit narrow rejection contract. Recheck
  // provenance/receipt shape; this diagnostic contains no rejected strings
  // and is never interpreted as evidence for an entity span.
  if (response.execution?.remoteNerRejected!==undefined || response.execution?.remoteNerRepairJournal!==undefined) {
    const d=response.execution.remoteNerRejected,layer=response.layers.ner;
    const attempts=layer?.attempts,local=attempts?.at(-1),remote=attempts?.at(-2);
    const journal=response.execution.remoteNerRepairJournal, initial=attempts?.at(-3);
    const repairPath=journal!==undefined;
    requireValue(request.mode==="hybrid" && response.execution.mode==="hybrid" &&
      effectiveTasks.includes("ner") && layer?.status==="success" && layer.result?.items?.length>0 &&
      !response.entityReview && !response.independentLocalNer &&
      d && Object.keys(d).length===5 && d.reason==="sourceMismatch" &&
      Number.isSafeInteger(d.rejected) && d.rejected>=1 && d.rejected<=128 &&
      d.acceptedRemoteRows===0 && d.localSource==="independentValidated" && d.scope==="allLiteralRowsAbsent" &&
      response.execution.localFallbackLayers?.includes("ner") &&
      response.execution.localFallbackReasons?.ner===(repairPath?"unanchoredProviderEntitiesAfterRepair":"unanchoredProviderEntities") &&
      local?.provider==="local" && local.status==="success" &&
      typeof remote?.provider==="string" && remote.provider!=="local" && remote.status==="failed" &&
      remote.error?.code==="sourceMismatch" &&
      (repairPath || (remote.phase==="initial" && remote.error?.issues?.sourceMismatch===d.rejected &&
        Date.parse(local.finishedAt)<=Date.parse(remote.startedAt))),
      "invalidLocalNerRejectionReceipt");
    if(repairPath){
      requireValue(journal && Object.keys(journal).length===6 && journal.source==="validatedBeforeRemote" &&
        Number.isSafeInteger(journal.initialAttempts) && journal.initialAttempts>=1 &&
        journal.repairAttempts===1 && response.execution.repairCalls===1 &&
        Number.isSafeInteger(journal.initialRejected) && journal.initialRejected>=1 &&
        Number.isSafeInteger(journal.repairRejected) && journal.repairRejected>=1 &&
        journal.initialRejected+journal.repairRejected===d.rejected && journal.allWhollyAbsent===true &&
        initial?.provider===remote.provider && initial.status==="failed" && initial.phase==="initial" &&
        remote.phase==="repair" && initial.error?.code==="sourceMismatch" &&
        initial.error?.issues?.sourceMismatch===journal.initialRejected &&
        remote.error?.issues?.sourceMismatch===journal.repairRejected &&
        Date.parse(local.finishedAt)<=Date.parse(initial.startedAt) &&
        Date.parse(initial.startedAt)<=Date.parse(remote.startedAt),
        "invalidLocalNerRepairJournal");
    }
  }
  const nerAttempts=response.layers.ner?.attempts;
  if(response.execution?.remoteNerReferenceRecovery!==undefined ||
      response.execution?.localFallbackReasons?.ner==="conflictingReferencesAfterRepair" ||
      (nerAttempts?.at(-1)?.provider==="local" && nerAttempts?.at(-2)?.phase==="repair" &&
       nerAttempts?.at(-3)?.error?.code==="conflictingEntityReference" &&
       nerAttempts.at(-1)?.status==="success" && response.execution?.localFallbackLayers?.includes("ner"))){
    const d=response.execution.remoteNerReferenceRecovery,layer=response.layers.ner;
    const attempts=layer?.attempts,local=attempts?.at(-1),repair=attempts?.at(-2),initial=attempts?.at(-3);
    requireValue(request.mode==="hybrid" && response.execution.mode==="hybrid" &&
      effectiveTasks.includes("ner") && layer?.status==="success" && layer.result?.items?.length>0 &&
      layer.result.items.length<=512 && !response.entityReview && !response.independentLocalNer &&
      !response.execution.remoteNerRejected && !response.execution.remoteNerRepairJournal &&
      d && Object.keys(d).length===9 && d.source==="validatedBeforeRemote" &&
      d.scope==="entireLocalLayer" && d.localResultId===layer.result.resultId &&
      d.needsReview===true && d.acceptedRemoteRows===0 &&
      Number.isSafeInteger(d.initialFailures) && d.initialFailures>=1 &&
      Number.isSafeInteger(d.initialConflicts) && d.initialConflicts>=d.initialFailures && d.initialConflicts<=512 &&
      Number.isSafeInteger(d.excludedRemoteCandidates) && d.excludedRemoteCandidates>=0 &&
      ["conflictingEntityReference","invalidEntityReference","ambiguousEntityReference",
        "invalidOccurrence","invalidSentenceIndex","sourceMismatch","emptyLayer"].includes(d.repairReason) &&
      response.execution.repairCalls===1 &&
      response.execution.localFallbackLayers?.includes("ner") &&
      response.execution.localFallbackReasons?.ner==="conflictingReferencesAfterRepair" &&
      local?.provider==="local" && local.status==="success" && local.error===null &&
      typeof initial?.provider==="string" && initial.provider!=="local" &&
      repair?.provider===initial.provider && initial.status==="failed" && repair.status==="failed" &&
      initial.phase==="initial" && repair.phase==="repair" && initial.error?.code==="conflictingEntityReference" &&
      initial.error?.issues?.conflictingEntityReference===d.initialConflicts && repair.error?.code===d.repairReason &&
      Date.parse(local.finishedAt)<=Date.parse(initial.startedAt) &&
      Date.parse(local.finishedAt)<=Date.parse(repair.startedAt) &&
      Date.parse(initial.startedAt)<=Date.parse(initial.finishedAt) &&
      Date.parse(initial.startedAt)<=Date.parse(repair.startedAt) &&
      Date.parse(repair.startedAt)<=Date.parse(repair.finishedAt),
      "invalidLocalNerReferenceRecovery");
  }
  // Draft-only rows are outside layers so automatic snapshots cannot publish them.
  if(response.modelSentenceReview!==undefined)requireValue(exactModelSentenceReview(request,response),"invalidReview");
  if(response.partialSpeechReview!==undefined)requireValue(exactPartialSpeechReview(request,response),"invalidReview");
  if(response.editableDraft!==undefined)requireValue(exactEditableDraft(request,response),"invalidEditableDraft");
  if(response.localSentimentReview!==undefined)requireValue(exactLocalSentimentReview(request,response),"invalidReview");
  if (response.entityReview !== undefined) {
    const { rows, rejected, retainedFromPreviousAttempt } = response.entityReview ?? {};
    requireValue(effectiveTasks.includes("ner") && response.layers.ner.status === "failed" &&
      Number.isSafeInteger(rejected) && rejected >= 0 && Array.isArray(rows) && rows.length &&
      rows.every(row => Number.isSafeInteger(row?.occurrence)) &&
      (retainedFromPreviousAttempt === undefined || retainedFromPreviousAttempt === true), "invalidReview");
    convertItems("ner", rows, request.text);
  }
  if (response.independentLocalNer !== undefined) {
    const r=response.independentLocalNer, model=response.entityReview, layer=response.layers.ner;
    requireValue(request.mode==="hybrid" && response.execution?.mode==="hybrid" && effectiveTasks.includes("ner") &&
      layer.status==="failed" && layer.result===null && layer.error?.code==="sourceMismatch" &&
      model?.rows?.length && model.rejected>0 && !model.source && !model.retainedFromPreviousAttempt &&
      r && Object.keys(r).length===4 && r.source==="local-independent" && r.revisionId===request.revisionId &&
      r.textHash===response.textHash && Array.isArray(r.rows) && r.rows.length>0 && r.rows.length<=128 &&
      r.rows.every(row=>row && Object.keys(row).length===5 && Number.isSafeInteger(row.occurrence) &&
        Number.isSafeInteger(row.start) && Number.isSafeInteger(row.end)), "invalidReview");
    const rebuilt=convertItems("ner",r.rows,request.text), seen=new Set();
    requireValue(rebuilt.length===r.rows.length && rebuilt.every((v,i)=>{
      const x=r.rows[i], s=v.spans[0], key=JSON.stringify([s.start,s.end,v.label]);
      if(seen.has(key))return false;
      seen.add(key);
      return v.itemText===x.itemText && v.label===x.label && v.spans.length===1 &&
        s.start===x.start && s.end===x.end;
    }), "invalidReview");
  }
  if (response.failedBlockEntityReview !== undefined) {
    const {source,rows}=response.failedBlockEntityReview ?? {};
    requireValue((request.mode === undefined || request.mode === "hybrid") &&
      response.execution?.mode === "hybrid" && source === "local-unreadable-block" &&
      effectiveTasks.includes("ner") && response.layers.ner.status === "failed" &&
      Array.isArray(rows) && rows.length > 0 && rows.length <= 24 &&
      rows.every(row => typeof row?.itemText === "string" && typeof row.label === "string" &&
        Number.isSafeInteger(row.occurrence) && Number.isSafeInteger(row.start) &&
        Number.isSafeInteger(row.end) && Object.keys(row).length === 5), "invalidReview");
    const grounded=convertItems("ner",rows,request.text);
    requireValue(grounded.length === rows.length && grounded.every(({itemText,label,spans},index)=>{
      const r=rows[index], prior=rows[index-1];
      return itemText===r.itemText && label===r.label && spans.length===1 &&
        spans[0].start===r.start && spans[0].end===r.end && (!prior || prior.start<r.start ||
          (prior.start===r.start && (prior.end<r.end || (prior.end===r.end && prior.label<r.label))));
    }), "invalidReview");
  }
  if (response.modelAssertionReview !== undefined) {
    const review=response.modelAssertionReview;
    requireValue(request.mode==="model" && response.execution?.mode==="model" &&
      review && Object.keys(review).length===3 && review.source===assertionReviewSource &&
      review.revisionId===request.revisionId && review.tasks && typeof review.tasks==="object" &&
      !Array.isArray(review.tasks) && Object.keys(review.tasks).length>0, "invalidReview");
    const chars=Array.from(request.text);
    for(const [task,rows] of Object.entries(review.tasks)){
      const counts=response.execution.assertionDiagnostics?.[task];
      requireValue((task==="events" || task==="relations") && effectiveTasks.includes(task) &&
        response.layers[task].status==="failed" && response.layers[task].result===null &&
        Array.isArray(rows) && rows.length>0 && rows.length<=assertionReviewLimit &&
        Number.isSafeInteger(counts?.rejected) && counts.rejected>0 &&
        Number.isSafeInteger(counts?.verified) && counts.verified>=rows.length &&
        rows.every((row,i)=>exactAssertionReview(row,chars) && (!i || compareAssertionReview(rows[i-1],row)<0)),
        "invalidReview");
    }
  }
  if(response.roleOccurrenceReview!==undefined){
    const r=response.roleOccurrenceReview;
    requireValue(["model","hybrid"].includes(request.mode) && response.execution?.mode===request.mode &&
      r && Object.keys(r).length===4 && r.source===roleReviewSource &&
      r.revisionId===request.revisionId && r.textHash===hash(request.text) &&
      r.tasks && typeof r.tasks==="object" && !Array.isArray(r.tasks) &&
      Object.keys(r.tasks).length>0,"invalidRoleReview");
    for(const [task,rows] of Object.entries(r.tasks)){
      const layer=response.layers[task],counts=response.execution.assertionDiagnostics?.[task];
      requireValue(["relations","events"].includes(task)&&effectiveTasks.includes(task)&&
        layer?.status==="failed"&&layer.result===null&&Array.isArray(rows)&&rows.length>0&&rows.length<=roleReviewLimit&&
        Number.isSafeInteger(counts?.rejected)&&counts.rejected>0&&
        rows.every((row,i)=>row&&typeof row==="object"&&!Array.isArray(row)&&
          Number.isSafeInteger(layer.error?.issues?.[row.reason])&&
          layer.error.issues[row.reason]>0&&exactRoleOccurrenceReview(row,request.text,request.mode==="model"&&task==="events",
            effectiveTasks.includes("segmentation") ? response.layers.segmentation : null)&&
          (!i||compareRoleOccurrenceReview(rows[i-1],row)<0)),"invalidRoleReview");
    }
  }
  const count = effectiveTasks.filter(
    (task) => response.layers[task].status === "success",
  ).length;
  requireValue(
    response.status ===
      (count === effectiveTasks.length
        ? "success"
        : count
          ? "partialFailure"
          : "failed"),
    "invalidStatus",
  );
  return response;
}
