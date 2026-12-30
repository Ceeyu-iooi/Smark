import { smarkEnv } from "./env.js";
import {enrichEntities} from "./taxonomy.js";
import { firstSourceGraphemes } from "./modelGraphemeHints.js";
import { readModelPos, modelPosSurfaceCompatible } from "./modelPosEvidence.js";
import { hanlpRows, hanlpStageUsable } from "./localEvidence.js";
import { assertionLabel, assertionSignature, convertAssertions } from "./assertionEvidence.js";
import { mergeLocalDateClocks } from "./localDateClock.js";
import { assertionReviewRow, exactAssertionReview, compareAssertionReview, offsetAssertionReviewRow,
  assertionReviewLimit, assertionReviewSource } from "./modelAssertionReview.js";
import { roleReviewSource, roleReviewLimit, roleOptionLimit, roleReviewReasons, roleReviewKeys,
  shiftRoleOccurrenceDraft, materializeRoleOccurrenceRow, compareRoleOccurrenceReview } from "./roleOccurrenceReview.js";
import { excludeLocalTitleTimes } from "./localTitleTime.js";
import { timeEvidence } from "./timeEvidence.js";
import { moneyEvidence } from "./moneyEvidence.js";
import { maskedPeople, organizationHints, reconcileEntities } from "./entityEvidence.js";
import { canonicalEntityMatcher } from "./unicodeEvidence.js";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  taskTypes,
  hash,
  validateRequest,
  convertItems,
  positions,
  toRaw,
  validateResponse,
  validateCoverage,
  requireValue,
} from "./contract.js";
import {
  generate,
  cacheIdentity,
  readJson,
  atomicJson,
  runtimeRoot,
  recordCacheHit,
  validateProvider,
} from "./provider.js";
import { promptVersion } from "./prompts.js";
import { chunkLimitFor } from "./cache-model.mjs";
import { mapBounded, planChunks } from "./chunkPlan.js";
import { expandEvidenceTuple, normalizeEventRoles, normalizePos, indexValue, groundEntities, orderedLabels, roleReference } from "./modelOutput.js";
import { groundTokens, groundOrdered, quotedPair, repeatedPairLayout, mixedMirrorLayout, sentenceEvidence, sourceSentences, semanticSource, preserveSemanticNumbers, placeBorrowRoles, clauseActors, datedEventRoles, scopedEventRoles } from "./grounding.js";

import { isCaseRecord, reportedCondition, requestedRelief } from "./localRecord.js";
import { speechEvidence } from "./speechEvidence.js";
import { objectiveCaseNarrative } from "./localSentiment.js";
import { judgmentReconciler, transactionActors } from "./judgmentEvidence.js";
import { localItems, localTasks } from "./localAnnotation.js";
import { alignCorrections, recordEntities, recordKeywords, recordSemantics, structuredRecord } from "./recordAlignment.js";
import { hasLocalSixLayer, localSixItems, localSpeechPartial } from "./localSixLayers.js";
import {draftTransportFailures,speechEditableDraft, unresolvedDraft} from "./editableDraft.js";
import {partialSpeechTasks, modelPartialSpeech, assemblePartialSpeech, sentenceRanges,
  indexedSentenceReview, modelSentenceReview, modelSentenceGaps} from "./partialSpeechReview.js";
import { nonFactualContext } from "./localStructure.js";
import {assembleNonSpeechDraft,modelPartialSemantic,nonSpeechTasks} from "./partialNonSpeech.js";
import {localPartialAssertions} from "./localAssertionItems.js";
import { mentionGroups, expandRole, usesMentions, repairHybridEntityOrdinals } from "./hybrid.js";
import { lockCache } from './cacheLock.js';

/** 与实际请求的末尾斜杠和 JSON 默认值一致。先查规范写入位置，再兼容旧键。 */
function cacheVariants(config) {
  const base = config.baseUrl, path = base.replace(/\/$/, "");
  const urls = base.endsWith("//") ? [base] : [path, path + "/"];
  const modes = config.jsonMode === false ? [false] : [true, undefined];
  return urls.flatMap(baseUrl => modes.map(jsonMode => ({ ...config, baseUrl, jsonMode })));
}

export const adapterVersion = "2.17.0";
const unreadableReplies = new Set(["invalidProviderResponse","invalidJson","emptyCompletion","incompleteCompletion"]);
const unavailableReplies = new Set(["providerUnavailable","providerTimeout","providerHttpError","providerAuthentication","providerRateLimited","cacheBusy","cacheUnavailable"]);
const cacheIoErrors=new Set(["EACCES","EPERM","EROFS","ENOTDIR","ENOSPC","EDQUOT","EIO","EMFILE","ENFILE"]);
function cacheFailure(error){return error?.code==="cacheBusy"?"cacheBusy":cacheIoErrors.has(error?.code)?"cacheUnavailable":null;}
const graphemeSegmenter = new Intl.Segmenter("zh", { granularity: "grapheme" });

const chunkDelimiters = new Map(Object.entries({
  "“": "”", "‘": "’", "「": "」", "『": "』", "（": "）", "【": "】",
  "《": "》", "〈": "〉", "(": ")", "[": "]", '"': '"',
}));

// Prefer real sentence breaks. A top-level Chinese comma is a fallback; ASCII
// commas are not safe (e.g. a currency amount). Keep punctuation inside balanced
// quoted/bracketed material from attracting a split before its closing marks.
function chunkBreakStrength(chars) {
  const strength = new Uint8Array(chars.length + 1);
  const closing = [];
  let sentenceEnd = false;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (c === "\r" || c === "\n") {
      closing.length = 0;
      strength[i + 1] = 2;
      sentenceEnd = false;
    } else if (closing.length && c === closing.at(-1)) {
      closing.pop();
      if (!closing.length && sentenceEnd) strength[i + 1] = 2;
    } else if (chunkDelimiters.has(c)) {
      closing.push(chunkDelimiters.get(c));
      sentenceEnd = false;
    } else if (/[。！？!?；;]/u.test(c)) {
      sentenceEnd = true;
      if (!closing.length) strength[i + 1] = 2;
    } else {
      sentenceEnd = false;
      if (!closing.length && c === "，") strength[i + 1] = 1;
    }
  }
  return strength;
}

// Compute evidence before partitioning. Only use text-derived signals so
// changing the task list or losing an optional worker cannot move boundaries.
function evidenceRanges(text) {
  const ranges = [...organizationHints(text), ...maskedPeople(text), ...moneyEvidence(text)]
    .map(({ start, end }) => [start, end]);
  for (const { start, word } of timeEvidence(text))
    ranges.push([start, start + Array.from(word).length]);
  // Keep numeric identifiers, decimal amounts and dates together even when
  // the surrounding context is insufficient to classify them.
  let offset = 0, cp = 0;
  for (const match of text.matchAll(/[0-9]+(?:[./,:：，年月日时分-][0-9]+)*(?:[年月日号时分秒]|(?:万|亿)?元)?/gu)) {
    cp += Array.from(text.slice(offset, match.index)).length;
    offset = match.index;
    ranges.push([cp, cp + match[0].length]);
  }
  return ranges;
}

// A long periodic list is a copying trap for token generation. Find its
// shortest exact period using a prefix table, then let planChunks infer
// identical units once. Ordinary prose, quotes and repeated sentences stay
// on the normal sentence path. Never cross an indivisible source range.
function periodicList(chars, start, ceiling, preferred) {
  if (ceiling - start < 128) return null;
  const prefix = new Uint32Array(ceiling - start);
  let period = 0, covered = 0, separator = false;
  for (let i = 0; i < prefix.length; i++) {
    const c = chars[start + i];
    if (c === "、" || c === "，") separator = true;
    else if (!/[\p{L}\p{N} ]/u.test(c)) break;
    if (!i) continue;
    let k = prefix[i - 1];
    while (k && c !== chars[start + k]) k = prefix[k - 1];
    if (c === chars[start + k]) k++;
    prefix[i] = k;
    const size = i + 1 - k;
    if (separator && i + 1 >= 128 && size >= 8 && i + 1 >= 4 * size && (i + 1) % size === 0) {
      period = size;
      covered = i + 1;
    }
  }
  if (!period) return null;
  const stride = Math.ceil(32 / period) * period;
  let end = start + Math.floor(covered / stride) * stride;
  // Do not strand closing marks or a separator in a new request.
  if (end < chars.length && /[\p{P}\s]/u.test(chars[end])) end -= stride;
  if (end - start < 2 * stride) return null;
  for (let i = start + stride; i <= end; i += stride)
    if (!preferred[i]) return null;
  return { stride, end };
}

/** Bounded, lossless chunks. Boundaries may not split graphemes (such as
 * emoji sequences or CRLF) or previously validated tokens. A single indivisible
 * unit larger than the nominal budget is kept whole so the loop still advances. */
export function chunks(text, limit = 650, retained = [], protectedRanges) {
  requireValue(Number.isSafeInteger(limit) && limit >= 1, "invalidChunkLimit");
  const chars = Array.from(text);
  if (chars.length === 0) return [];
  if (chars.length <= limit && chars.length < 128) return [{ text, start: 0 }];
  const legal = new Uint8Array(chars.length + 1);
  legal[0] = 1;
  let pos = 0;
  for (const { segment } of graphemeSegmenter.segment(text)) {
    pos += Array.from(segment).length;
    legal[pos] = 1;
  }
  for (const { spans: [span] } of retained) legal.fill(0, span.start + 1, span.end);
  // Preferred boundaries are soft constraints. Overlapping or overlong
  // evidence must never force an oversized request or split a retained token.
  const preferred = legal.slice();
  for (const [from, to] of protectedRanges ?? evidenceRanges(text)) {
    if (from >= 0 && to <= chars.length && to - from <= limit)
      preferred.fill(0, from + 1, to);
  }
  const breakStrength = chunkBreakStrength(chars);
  const result = [];
  let start = 0;
  while (start < chars.length) {
    const ceiling = Math.min(chars.length, start + limit);
    const list = periodicList(chars, start, ceiling, preferred);
    if (list) {
      while (start < list.end) {
        result.push({ text: chars.slice(start, start + list.stride).join(""), start });
        start += list.stride;
      }
      continue;
    }
    let end = ceiling;
    if (end < chars.length) {
      let soft = 0;
      for (let i = end; i > start + Math.floor(limit / 2); i--) {
        if (!preferred[i]) continue;
        if (breakStrength[i] === 2) {
          end = i;
          soft = 0;
          break;
        }
        if (!soft && breakStrength[i] === 1) soft = i;
      }
      if (soft) end = soft;
      // If a forced cut bisects evidence, keep nearby predicates and
      // negation with it when a short clause boundary is available.
      if (end === ceiling && legal[end] && !preferred[end]) {
        const floor = start + Math.floor(limit / 2);
        for (let i = end - 1; i > floor; i--) {
          if (preferred[i] && /[：、]/u.test(chars[i - 1])) {
            end = i;
            break;
          }
        }
      }
      while (end > start && !preferred[end]) end--;
      if (end === start) {
        end = ceiling;
        while (end > start && !legal[end]) end--;
      }
      if (end === start) {
        end = ceiling + 1;
        while (!legal[end]) end++;
      }
    }
    result.push({ text: chars.slice(start, end).join(""), start });
    start = end;
  }
  return result;
}
function caseClauses(text) {
  if (!/(?:原告|被告|本院)/u.test(text) || !/借款|借条|借取|借给|出借/u.test(text)) return;
  const clauses = sourceSentences(text, /(?:[。；;！？!?\r\n]+[”’」』]*|(?<!\d)[，,]|[，,](?!\d))/gu,
    index => !/[，,]/u.test(text[index]) ||
      !/(?:\d{1,2}月\d{1,2}日|为由)$/u.test(text.slice(Math.max(0,index-8),index)));
  return Object.fromEntries(clauses.map((entry,i) => ["C" + i,entry]));
}

// A legacy process can retain unknown cache metadata while rewriting the
// token/POS rows. Check the stamp against the exact stored pair.
function modelPosRowsDigest(entry) {
  if (!Array.isArray(entry.segmentation) || !Array.isArray(entry.pos)) return null;
  return hash(JSON.stringify(["model-pos-rows-v1",entry.segmentation,entry.pos]));
}
function hasModelPosEvidence(entry) {
  return entry.posEvidenceVersion === 1 && typeof entry.posEvidenceRows === "string" &&
    entry.posEvidenceRows === modelPosRowsDigest(entry) &&
    entry.pos.every(row => modelPosSurfaceCompatible(entry.segmentation[row?.tokenIndex]?.itemText,row?.label));
}
function stampModelPosEvidence(entry) {
  const digest = modelPosRowsDigest(entry);
  if (!digest) {
    delete entry.posEvidenceVersion;
    delete entry.posEvidenceRows;
    return;
  }
  entry.posEvidenceVersion = 1;
  entry.posEvidenceRows = digest;
}

function posCandidate(payload, preserveModelSymbols, modelOnly = false) {
  return (payload.tokens || []).map(([itemText, label], tokenIndex) => {
    const normalized = normalizePos(itemText,label,preserveModelSymbols);
    if (modelOnly) requireValue(modelPosSurfaceCompatible(itemText,normalized), "invalidPos");
    return { tokenIndex, label: normalized };
  });
}

function hasSingleModelPosStream(payload) {
  const compact = ["posLabels","pos_labels","pos"].filter(key=>Object.hasOwn(payload,key)).length;
  return compact===0 || (compact===1 && !Object.hasOwn(payload,"tokens"));
}

function candidate(task, payload, sentences, semanticSegments, legacySemantic = null, clauses = null, modelOnly = false) {
  const value = payload[task];
  const evidence = (reference) => {
    if (typeof reference === "string") return reference;
    const units = task === "semantic" ? semanticSegments : sentences;
    if (Number.isSafeInteger(reference) && !Array.isArray(payload.evidence) && units[reference])
      return units[reference].itemText;
    requireValue(
      Number.isSafeInteger(reference) &&
        reference >= 0 &&
        Array.isArray(payload.evidence) &&
        typeof payload.evidence[reference] === "string",
      "invalidEvidenceReference",
    );
    return payload.evidence[reference];
  };
  if (task === "segmentation")
    return (payload.tokens || []).map((tuple) => ({ itemText: tuple[0] }));
  if (["intent", "sentiment", "semantic"].includes(task)) {
    let source = task === "semantic" ? semanticSegments : sentences, labels;
    try {
      labels = orderedLabels(task, payload, source, modelOnly);
    } catch (error) {
      if (task !== "semantic" || !legacySemantic || error.code !== "incompleteSentenceLabels") throw error;
      const previous = legacySemantic();
      if (previous.length <= source.length) throw error;
      // Accept only a complete legacy unit set; the later numeric check
      // still requires the two sides of each old split to agree exactly.
      labels = orderedLabels(task, payload, previous, modelOnly);
      source = previous;
    }
    if (labels) return source.map((sentence, index) => ({ ...sentence, label: normalizeSentenceLabel(task, labels[index]) }));
  }
  requireValue(Array.isArray(value), "missingLayer", "模型缺少所选标注层。");
  if (task === "keywords") return value.map((itemText) => ({ itemText }));
  if (["sentiment", "intent", "semantic"].includes(task)) {
    const entries = value.map((tuple) => ({
      itemText: evidence(tuple[0]),
      label: normalizeSentenceLabel(task, tuple[1]),
      occurrence: indexValue(tuple[2]),
    }));
    // Width-only parenthesis differences in a complete ordered echo. Keep
    // the original punctuation and offsets, never fold digits or names.
    const fold = s => s.replaceAll("（", "(").replaceAll("）", ")");
    if (task !== "semantic" && entries.length === sentences.length &&
        entries.every(({itemText, occurrence}, i) => occurrence === sentences[i].occurrence &&
          fold(itemText) === fold(sentences[i].itemText) &&
          (itemText === sentences[i].itemText || !sentences.some(s => s.itemText === itemText))))
      return entries.map(({label}, i) => ({...sentences[i], label}));
    return entries;
  }
  if (["relations", "events"].includes(task))
    return value.map((input) => {
      const raw = Array.isArray(input) && input.length===1 && Array.isArray(input[0]) ? input[0] : input;
      const item = expandEvidenceTuple(task, raw);
      if (!Object.hasOwn(item, "sentenceIndex")) return { ...item, itemText: evidence(item.itemText) };
      const { sentenceIndex: rawIndex, ...entry } = item;
      if (typeof rawIndex === "string" && /^C\d+$/u.test(rawIndex)) {
        requireValue(clauses && Object.hasOwn(clauses, rawIndex), "invalidEvidenceReference");
        return {...entry, ...clauses[rawIndex], sentenceIndex:rawIndex};
      }
      const sentenceIndex = indexValue(rawIndex);
      requireValue(Number.isInteger(sentenceIndex) && sentences[sentenceIndex], "invalidSentenceIndex");
      return { ...entry, ...sentences[sentenceIndex], sentenceIndex };
    });
  return value;
}
// Multiple spellings describe one semantic classification, not independent
// votes. Compare after canonical label normalization and exact source grounding
// so an ignored malformed/contradictory spelling cannot make a layer pass.
function semanticCandidate(payload, text, sentences, view, clauses, modelOnly) {
  const keys = ["semantic", "semanticLabels", "semantic_labels"].filter(k => Object.hasOwn(payload,k));
  const parse = fields => candidate("semantic", fields, sentences, view.segments, view.numeric.length ? view.legacy : null, clauses, modelOnly);
  if (keys.length < 2) return parse(payload);
  let first, baseline, firstError;
  for (const key of keys) {
    const fields = { [key]: payload[key], evidence:payload.evidence };
    let rows, meaning;
    try {
      rows = groundOrdered(parse(fields),text);
      const items = convertItems("semantic",rows,text);
      validateCoverage("semantic",items,text);
      meaning = preserveSemanticNumbers(items,view.numeric,text).map(({label,spans}) => [label,spans]);
    } catch (error) {
      if (modelOnly) throw error;
      firstError ??= error;
      continue;
    }
    if (!first) { first=rows; baseline=meaning; }
    else requireValue(isDeepStrictEqual(baseline,meaning),
      modelOnly ? "invalidEvidenceReference" : "conflictingSemanticFields");
  }
  // In hybrid, if neither encoding is usable, preserve normal recovery (with
  // its original failure reason). One valid and one broken encoding is not a
  // trustworthy classification, and must not be replaced silently.
  if (!first && firstError) throw firstError;
  requireValue(!firstError, "conflictingSemanticFields");
  return first;
}
// A keyword is ranked by the first occurrence in the model's list, and
// the contract locates every EXACT source occurrence of its final spelling.
function groundKeywords(rows, text, matchCanonical) {
  requireValue(rows.length <= 10, "tooManyKeywords");
  const seen = new Set();
  const grounded = [];
  for (const { itemText } of rows) {
    requireValue(typeof itemText === "string" && itemText.isWellFormed() && itemText.trim(), "invalidItem");
    let word = text.includes(itemText) ? itemText : itemText.trim();
    if (!text.includes(word)) {
      const spellings = new Set(matchCanonical(text, word).map(hit => hit.word));
      requireValue(spellings.size === 1, "sourceMismatch");
      [word] = spellings;
    }
    if (!seen.has(word)) {
      seen.add(word);
      grounded.push({ itemText: word });
    }
  }
  return grounded;
}
// Only exact UI equivalents and unambiguous enum spellings. Keep unknown
// classifications visible to the contract validator instead of guessing OTHER.
const semanticAliases = new Map([
  ["主题","TOPIC"], ["列举分点","LIST_ITEM"], ["说明","EXPLANATION"],
  ["总结","CONCLUSION"], ["其他","OTHER"], ["LIST-ITEM","LIST_ITEM"],
  ["LIST ITEM","LIST_ITEM"], ["LISTITEM","LIST_ITEM"],
]);
function normalizeSentenceLabel(task, value) {
  if (typeof value !== "string") return value;
  const label = value.trim().toUpperCase();
  return task === "semantic" ? semanticAliases.get(label) ?? label : label;
}
// A unique exact quote cannot refer to another occurrence. When it repeats,
// preserve the supplied index for strict validation instead of guessing.
function uniqueEvidence(item, text) {
  const starts = positions(text, item.itemText);
  requireValue(starts.length > 0, "sourceMismatch");
  if (starts.length === 1) return { ...item, occurrence: 0 };
  const occurrence = indexValue(item.occurrence);
  requireValue(Number.isInteger(occurrence), "invalidOccurrence");
  return { ...item, occurrence };
}

function groundRelation(item, text, sentences, hints, matchCanonical = canonicalEntityMatcher(), judicial = false, scoped = false, modelOnly = false) {
  const { sentenceIndex, ...original } = item;
  const clause = typeof sentenceIndex === "string" && /^C\d+$/u.test(sentenceIndex);
  if (clause) {
    hints = [];
    const values = item.roles ? Object.values(normalizeEventRoles(item.roles)).flat() : [item.subject,item.object];
    requireValue(values.every(value => typeof value === "string" && value.trim()), "invalidEvidenceReference");
  }
  original.label = assertionLabel(original.label);
  const placeActors = evidence => {
    const scoped = datedEventRoles(evidence, text) ?? scopedEventRoles(evidence, text);
    if (scoped) return { ...evidence, roles: scoped };
    const roles = evidence.roles;
    if (roles && (roles.subject?.length !== 1 || roles.object?.length !== 1)) return evidence;
    const subject = roles ? roles.subject[0] : evidence.subject;
    const object = roles ? roles.object[0] : evidence.object;
    // Resolve exact indices before looking for a matching clause. Otherwise
    // the first repeated literal fails before its partner can disambiguate it.
    const anchor = value => sentenceIndex === undefined
      ? value : roleReference(expandRole(value, hints, sentenceIndex, text), sentences, text);
    const from = anchor(subject), to = anchor(object);
    const pair = (judicial && transactionActors(evidence, from, to, text)) ||
      clauseActors(evidence, from, to, text);
    if (!pair) return evidence;
    return roles ? {...evidence,roles:{...roles,subject:[pair[0]],object:[pair[1]]}} :
      {...evidence,subject:pair[0],object:pair[1]};
  };

  // Before resolving ambiguous literals individually, use both arguments
  // and the verb together. Multiple matching clauses remain ambiguous.
  if (original.roles) original.roles = normalizeEventRoles(original.roles);
  const entry = sentenceIndex === undefined ? original : placeActors(original);
  const resolveRole = value => {
    const role = roleReference(expandRole(value, hints, sentenceIndex, text), sentences, text);
    // A quoted role can use an equivalent Unicode spelling returned by the
    // provider, but only the explicitly cited sentence can supply its span.
    // An explicit occurrence or indexed role always keeps its own meaning.
    if (sentenceIndex === undefined || typeof role !== "string" || !role.trim()) return role;
    const sentence = clause ? original : sentences[sentenceIndex];
    const candidates = clause && sentence.itemText.includes(role)
      ? positions(sentence.itemText,role).map(start => ({start,word:role}))
      : matchCanonical(sentence.itemText, role);
    if (!candidates.length) {
      requireValue(!clause && (!scoped || sentence.itemText.includes(role)), "invalidEvidenceReference");
      return role;
    }
    requireValue(candidates.length === 1, "ambiguousRole");
    const [{start, word}] = candidates;
    const scope = positions(text, sentence.itemText)[sentence.occurrence];
    const occurrence = positions(text, word).indexOf(scope + start);
    requireValue(occurrence >= 0, "ambiguousRole");
    return {itemText:word, occurrences:[occurrence]};
  };
  if (entry.roles) {
    entry.roles = Object.fromEntries(Object.entries(entry.roles).map(([name, values]) => {
      return [name, values.map(resolveRole)];
    }));
  } else {
    entry.subject = resolveRole(entry.subject);
    entry.object = resolveRole(entry.object);
  }
  if (clause) return entry;
  if (sentenceIndex === undefined) {
    const selected = uniqueEvidence(entry, text);
    const expanded = sentenceEvidence([selected], text)[0];
    return quotedPair(selected, expanded, text, !modelOnly) || placeActors(placeBorrowRoles(expanded, text));
  }
  const roles = entry.roles ? Object.values(entry.roles).flat() : [entry.subject, entry.object];
  const words = [...new Set(roles.filter(role => typeof role === "string" && role.trim()))];
  // An explicit cross-sentence role carries its own occurrences. For plain
  // strings allow correction only when two distinct anchors identify one sentence.
  const covers = sentence => words.every(word => sentence.itemText.includes(word));
  if (words.length >= 2 && !covers(entry) && roles.every(role => typeof role === "string")) {
    const matches = sentences.filter(covers);
    if (matches.length === 1) {
      const [target] = matches;
      const action = typeof entry.label === "string" ? entry.label.trim() : "";
      // When the cited sentence actually names the action, moving it to a
      // roles-only sentence invents an assertion. Abstract labels with no
      // literal predicate in the cited sentence keep the existing fallback.
      requireValue(!/^[\p{Script=Han}]{2,12}$/u.test(action) ||
        !entry.itemText.includes(action) || target.itemText.includes(action), "conflictingSentenceAction");
      return placeActors(placeBorrowRoles({ ...entry, ...target }, text));
    }
  }
  return placeActors(placeBorrowRoles(entry, text));
}
const assertionTasks = new Set(["relations", "events"]);
const assertionDiagnosticLimit = 128;
function convertAutomatic(task, raw, text, tokens) {
  if (assertionTasks.has(task)) return convertAssertions(task, raw, text);
  return { items: convertItems(task, raw, text, tokens), raw };
}
function assertionReviewFromCitation(task,raw,item,text) {
  if(assertionLabel(raw.label)!==item.label)return;
  const hits=positions(text,raw.itemText);
  const occurrence=raw.occurrence===undefined && hits.length===1?0:indexValue(raw.occurrence);
  const start=Number.isSafeInteger(occurrence)?hits[occurrence]:undefined;
  if(start===undefined)return;
  const row=assertionReviewRow(task,item,{itemText:raw.itemText,start,end:start+Array.from(raw.itemText).length});
  if(!row)return;
  const sameRole=(original,role)=>{
    if(Array.isArray(original))original=original.length===1?original[0]:null;
    if(typeof original==="string")return original===role.itemText;
    const refs=original?.occurrences ?? [original?.occurrence];
    const index=Array.isArray(refs) && refs.length===1?indexValue(refs[0]):null;
    return original?.itemText===role.itemText && Number.isSafeInteger(index) && positions(text,role.itemText)[index]===role.start;
  };
  if(sameRole(raw.roles?.subject??raw.subject,row.subject) &&
    sameRole(raw.roles?.object??raw.object,row.object))return row;
}

/** Optional exact-source positions for a rejected literal role. Nothing
 * returned here is an assertion or used to choose a role. */
function roleOccurrenceDraft(task,raw,text,sentences,hints,reason,encodedEvent=false) {
  if(smarkEnv("ROLE_POSITION_REVIEW")==="0" || !raw || (!encodedEvent && !roleReviewReasons.has(reason)))return;
  try {
    const label=assertionLabel(raw.label), chars=Array.from(text);
    if(chars.length>2000 || typeof raw.itemText!=="string" || Array.from(raw.itemText).length>650)return;
    const hits=positions(text,raw.itemText);
    const nth=raw.occurrence===undefined&&hits.length===1?0:indexValue(raw.occurrence);
    const start=Number.isSafeInteger(nth)?hits[nth]:undefined;
    if(start===undefined)return;
    const citation={itemText:raw.itemText,start,end:start+Array.from(raw.itemText).length};
    const input=task==="relations"?{subject:[raw.subject],object:[raw.object]}:normalizeEventRoles(raw.roles);
    const roles=[];
    for(const role of roleReviewKeys){
      if(!Array.isArray(input[role]))continue;
      for(let index=0;index<input[role].length&&index<20&&roles.length<12;index++){
        const value=input[role][index];let expanded;
        try{expanded=expandRole(value,hints,raw.sentenceIndex,text);}catch{continue;}
        const word=typeof expanded==="string"?expanded:expanded?.itemText;
        if(typeof word!=="string"||!word.trim()||!word.isWellFormed()||
            /[\p{Cc}\u2028\u2029]/u.test(word)||Array.from(word).length>64)continue;
        const starts=positions(text,word);
        if(!starts.length)continue;
        let reference="literal",scope=null,selectedStarts=[];
        if(typeof expanded==="object"&&expanded!==null){
          reference="invalidExplicit";
          try{
            const resolved=roleReference(expanded,sentences,text);
            const indexes=resolved.occurrences;
            if(Array.isArray(indexes)&&indexes.length&&indexes.length<=roleOptionLimit&&
                new Set(indexes).size===indexes.length&&indexes.every(i=>Number.isSafeInteger(i)&&starts[i]!==undefined)){
              reference="explicit";selectedStarts=indexes.map(i=>starts[i]);
            }
          }catch(error){
            if(error.code==="ambiguousRole" && expanded.sentenceIndex!==undefined &&
                expanded.occurrence===undefined && expanded.occurrences===undefined){
              const i=indexValue(expanded.sentenceIndex),s=sentences[i];
              const at=s&&positions(text,s.itemText)[s.occurrence];
              if(Number.isSafeInteger(i)&&at!==undefined){
                reference="sentence";scope={start:at,end:at+Array.from(s.itemText).length};
              }
            }
          }
        }
        roles.push({role,index,itemText:word,reference,scope,selectedStarts});
      }
    }
    if(roles.length)return {reason,label,citation,block:{start:0,end:chars.length},roles};
  }catch{/* optional diagnostics never alter the original failure */}
}

// Some joint completions serialize just the roles object a second time.
// Never repair the event or parse partial JSON. Keep the strict failure and
// defer repeated literals until the final segmentation is available.
function encodedEventLocations(row,raw,text,sentences) {
  if(!Array.isArray(row) || row.length!==3 || !Number.isSafeInteger(row[0]) ||
      !raw || row[0]!==raw.sentenceIndex || row[1]!==raw.label || row[2]!==raw.roles ||
      typeof raw.roles!=="string" || raw.roles.length>1024 || !raw.roles.startsWith("{"))return;
  try{
    const roles=JSON.parse(raw.roles);
    if(!roles || Object.keys(roles).length!==2 || JSON.stringify(roles)!==raw.roles ||
        !["subject","object"].every(k=>Array.isArray(roles[k])&&roles[k].length===1&&
          typeof roles[k][0]==="string"))return;
    const draft=roleOccurrenceDraft("events",{...raw,roles},text,sentences,[],"invalidRoles",true);
    if(!draft || draft.label!==raw.label || draft.roles.length!==2)return;
    if(materializeRoleOccurrenceRow(draft,text,true))return {draft,repeated:false};
    if(draft.roles.some(r=>positions(draft.citation.itemText,r.itemText).length>1))
      return {draft,repeated:true};
  }catch{/* Unknown or malformed role formats are not reviewable. */}
}

/** Publish only diagnostic counts to execution. For pure-model failures a
 * separate, bounded exact-evidence receipt is eligible for manual review. */
function assertionDiagnostics(task, payload, text, sentences, hints, judicial, clauses, modelOnly, includeModelReview) {
  const supplied=payload?.[task];
  if(!Array.isArray(supplied) || !supplied.length) return;
  const good=new Set(), issues={}, review=[], roleOptions=[], encodedOptions=[], repeatedOptions=[];
  const chars=modelOnly?Array.from(text):null;
  let rejected=0;
  for(const row of supplied.slice(0,assertionDiagnosticLimit)){
    let raw;
    try{
      [raw]=candidate(task,{...payload,[task]:[row]},sentences,[],null,clauses);
      const [item]=convertAutomatic(task,[groundRelation(raw,text,sentences,hints,undefined,judicial,Boolean(clauses && judicial),modelOnly)],text,[]).items;
      const key=assertionSignature(item);
      if(chars && review.length<assertionReviewLimit){
        const draft=assertionReviewFromCitation(task,raw,item,text);
        if(exactAssertionReview(draft,chars) && !review.some(row=>compareAssertionReview(draft,row)===0))review.push(draft);
      }
      good.add(key);
    }catch(error){
      const code=typeof error.code==="string" && /^[a-z][a-zA-Z0-9]{0,60}$/u.test(error.code)
        ? error.code : "invalidAnnotation";
      issues[code]=(Object.hasOwn(issues,code)?issues[code]:0)+1;
      if(includeModelReview && task==="events" && code==="invalidRoles" && !Object.hasOwn(payload,"evidence") &&
         encodedOptions.length<roleReviewLimit && smarkEnv("ROLE_POSITION_REVIEW")!=="0"){
        const option=encodedEventLocations(row,raw,text,sentences);
        if(option?.repeated){
          if(repeatedOptions.length<roleReviewLimit)repeatedOptions.push(option.draft);
        }else if(option)encodedOptions.push(option.draft);
      }
      if(roleOptions.length<roleReviewLimit){
        const draft=roleOccurrenceDraft(task,raw,text,sentences,hints,code);
        if(draft)roleOptions.push(draft);
      }
      rejected++;
    }
  }
  if(!rejected && supplied.length<=assertionDiagnosticLimit) return;
  return {verified:good.size,rejected,uninspected:Math.max(0,supplied.length-assertionDiagnosticLimit),issues,review,roleOptions,encodedOptions,repeatedOptions};
}
/** 单段码点上限：仍是一整句时按句内逗号/分号软切，避免屏幕上出现超长段落。 */
export const paragraphSoftLimit = 800;
/** 语义弱边界左侧至少保留的码点数：不足说明本句尚未说完，不能断段。 */
export const paragraphSemanticMinLeft = 60;
/** 语义弱边界右侧至少保留的码点数：避免切出过短尾段。 */
export const paragraphSemanticMinRight = 20;
const sentenceEnd = /[。！？!?；;]/u;
const sentenceCloser = /[”’」』）】》〉〕］"']/u;
const softSplitMark = /[，、：,:]/u;

function lowerBound(points, value) {
  let low = 0,
    high = points.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (points[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}
/** 超长段落按句内逗号/分号向下寻找切点；码点下标，绝不切开可能由代理对组成的字符。 */
function splitLongParagraph(chars, start, end) {
  const pieces = [];
  let cursor = start;
  while (end - cursor > paragraphSoftLimit) {
    const floor = cursor + Math.floor(paragraphSoftLimit * 0.4);
    let split = -1;
    for (let index = cursor + paragraphSoftLimit; index > floor; index--)
      if (softSplitMark.test(chars[index - 1])) {
        split = index;
        break;
      }
    if (split <= cursor) break;
    // 与段落选用同一归属规则：切点后的空白留给前一段尾，后一段以非空白开头。
    while (split < end && /\s/u.test(chars[split])) split++;
    pieces.push([cursor, split]);
    cursor = split;
  }
  if (cursor < end) pieces.push([cursor, end]);
  return pieces;
}
/**
 * 原文分段（paragraphs 层）：只切强边界（换行与句末标点），语义边界仅作弱边界。
 * 强边界：`\r\n`、单独的 `\r`、`\n` 之后，以及 `。！？!?；;` 连同其后的收尾引号/括号之后。
 * 弱边界：语义片段起点，只有恰好落在强边界上，或夹在两个强边界之间、左侧已积累
 * >=60 码点且右侧还剩 >=20 码点时，才允许断段，避免在有语义层时把短句切碎。
 * 边界之间的纯空白并入前一段落，因此段首不出现空白（全文首段可保留原文前导空白），
 * 段落之间原有的空白/换行仍留在前一段尾部以保证拼接 == 原文。全空白文本返回单个段。
 * 返回值保持 items 结构（itemText 与码点 spans），由 convertItems 重新校验并重建身份。
 */
export function paragraphUnits(text, semantic = []) {
  const chars = Array.from(text);
  if (!chars.length) return [];
  const strong = new Set([0, chars.length]);
  for (let index = 0; index < chars.length; index++) {
    const char = chars[index];
    if (char === "\r") {
      strong.add(chars[index + 1] === "\n" ? index + 2 : index + 1);
      continue;
    }
    if (char === "\n") {
      strong.add(index + 1);
      continue;
    }
    if (sentenceEnd.test(char)) {
      let end = index + 1;
      while (
        end < chars.length &&
        (sentenceCloser.test(chars[end]) || sentenceEnd.test(chars[end]))
      )
        end++;
      strong.add(end);
    }
  }
  const strongPoints = [...strong].sort((a, b) => a - b);
  for (const item of semantic) {
    const start = item?.spans?.[0]?.start;
    if (
      !Number.isInteger(start) ||
      start <= 0 ||
      start >= chars.length ||
      strong.has(start)
    )
      continue;
    const index = lowerBound(strongPoints, start);
    const left = strongPoints[index - 1],
      right = strongPoints[index];
    if (
      start - left >= paragraphSemanticMinLeft &&
      right - start >= paragraphSemanticMinRight
    )
      strong.add(start);
  }
  const points = [...strong].sort((a, b) => a - b),
    ranges = [];
  for (let index = 0; index < points.length - 1; index++)
    ranges.push([points[index], points[index + 1]]);
  const isBlank = ([start, end]) =>
    chars.slice(start, end).every((char) => /\s/u.test(char));
  // 纯空白片段并入前一段落；位于最前的原文前导空白无处可并入，改为并入下一段，
  // 这样既没有空白段，也不丢失原文任何字符（拼接仍 == 原文）。
  const merged = [];
  for (const range of ranges) {
    if (!merged.length) {
      merged.push([...range]);
      continue;
    }
    if (isBlank(range)) merged[merged.length - 1][1] = range[1];
    else if (merged.length === 1 && isBlank(merged[0]))
      merged[0][1] = range[1];
    else merged.push([...range]);
  }
  // 段首不能是空白：把后一段开头的空白并入前一段尾部，保证每段都以非空白开头
  // （唯一例外是全文首段，它保留原文前导空白，否则无法无损覆盖）。
  for (let index = 1; index < merged.length; index++) {
    let start = merged[index][0];
    while (start < merged[index][1] && /\s/u.test(chars[start])) start++;
    merged[index - 1][1] = start;
    merged[index][0] = start;
  }
  return merged
    .flatMap(([start, end]) => splitLongParagraph(chars, start, end))
    .map(([start, end]) => ({
      itemText: chars.slice(start, end).join(""),
      spans: [{ start, end }],
    }));
}
/** Build readable paragraphs locally: preserve explicit lines, group short related
 * sentences, and never break an unfinished quotation/bracket at a sentence mark.
 * Semantic evidence can suggest a topic boundary only at a complete source unit.
 */
export function paragraphs(text, semantic = []) {
  const legal = /(?:原告|被告|本院|诉讼请求)/u.test(text);
  const units = paragraphUnits(text).flatMap(unit=>{
    if(!legal)return [unit];
    const parts=unit.itemText.split(/(?<=[：:，,][ \t\u3000]*)(?=(?:事实[和与及]理由|本院经审理|[0-9]{1,2}[、.．](?![0-9])|(?:委托(?:诉讼)?代理人|原告|被告人?)[：:]))/u);
    let start=unit.spans[0].start;
    return parts.map(itemText=>{
      const span={start,end:start+Array.from(itemText).length};
      start=span.end;
      return {itemText,spans:[span]};
    });
  });
  const source = Array.from(text);
  const topicStarts = new Set(semantic.map(item => item?.spans?.[0]?.start));
  const output = [];
  let start = 0, end = 0, size = 0, depth = 0, doubleQuote = false, singleQuote = false;
  const flush = () => { if (end > start) output.push({ itemText: source.slice(start,end).join(''), spans: [{start,end}] }); start=end; size=0; };
  for (let index=0; index<units.length; index++) {
    const unit=units[index];
    // An explicit section marker is stronger than a model topic hint.
    const heading=unit.itemText.trimStart();
    const section = legal && /^(?:(?:原告|被告人?|委托(?:诉讼)?代理人|法定代理人)(?:[：:]|.{1,10}[，,]|.{0,18}诉讼请求)|.{0,15}向本院提出诉讼请求|诉讼请求|事实[和与及]理由|本院(?:经审理|认定|查明)|经审理查明|[0-9]{1,2}[、.．](?![0-9]))/u.test(heading) || /^(?:第[一二三四五六七八九十百零〇0-9]+[章节篇]|[一二三四五六七八九十]+、|（[一二三四五六七八九十]+）)/u.test(unit.itemText);
    if (!depth && !doubleQuote && !singleQuote &&
        (section || (size >= 80 && topicStarts.has(unit.spans[0].start)))) flush();
    const chars = Array.from(unit.itemText);
    for (let i = 0; i < chars.length; i++) {
      const char = chars[i];
      if (char === '"') doubleQuote = !doubleQuote;
      else if (char === "'" && !(/[A-Za-z0-9]/.test(chars[i-1] || '') && /[A-Za-z0-9]/.test(chars[i+1] || ''))) singleQuote = !singleQuote;
      else if (/[“‘「『（【《(\[]/u.test(char)) depth++;
      else if (/[”’」』）】》)\]]/u.test(char)) depth=Math.max(0,depth-1);
    }
    end=unit.spans[0].end; size=end-start;
    const explicitLine=/[\r\n]\s*$/u.test(unit.itemText);
    const next=units[index+1];
    const nextLength=next ? next.spans[0].end-next.spans[0].start : 0;
    if (explicitLine) {
      flush();
      // A stray quote on a previous line must not suppress every future break.
      depth = 0;
      doubleQuote = singleQuote = false;
    } else if (!depth && !doubleQuote && !singleQuote &&
        (size >= 320 || (size >= 160 && size + nextLength > 320))) flush();
  }
  flush(); return output;
}
function mergeItems(task, parts, text) {
  if (task === "keywords") {
    const scores = new Map();
    for (const part of parts)
      part.items.forEach((item, index) =>
        scores.set(
          item.itemText,
          (scores.get(item.itemText) || 0) + 1 / (index + 1),
        ),
      );
    const words = [...scores.keys()]
      .sort(
        (a, b) =>
          scores.get(b) - scores.get(a) ||
          positions(text, a)[0] - positions(text, b)[0],
      )
      .slice(0, 10);
    return convertItems(
      task,
      words.map((itemText) => ({ itemText })),
      text,
    );
  }
  return parts.flatMap((part) =>
    part.items.map((item) => {
      const shift = (value) => ({
        ...value,
        itemId: randomUUID(),
        spans: value.spans.map((span) => ({
          ...span,
          start: span.start + part.start,
          end: span.end + part.start,
        })),
      });
      const result = shift(item);
      if (item.subject) result.subject = shift(item.subject);
      if (item.object) result.object = shift(item.object);
      if (item.roles)
        result.roles = Object.fromEntries(
          Object.entries(item.roles).map(([role, entries]) => [
            role,
            entries.map(shift),
          ]),
        );
      return result;
    }),
  );
}
export async function annotate(
  request,
  config,
  {
    previousResponse = null,
    previousMode,
    onProgress = () => {},
    providerCall = generate,
    cacheLocker = lockCache,
    localNlp = null,
    prepareKeywordFallback = null,
    mode = "hybrid",
    useCache = true,
    autoRepair = false,
    retryAutoRepair = false,
    modelReview = false,
    concurrency = Number(smarkEnv("CHUNK_CONCURRENCY") || 2),
  } = {},
) {
  const start=performance.now(), startedAt=new Date().toISOString();
  requireValue(["local", "hybrid", "model"].includes(mode), "invalidAnnotationMode");
  const { requestedTasks, effectiveTasks } = validateRequest(request);
  // Extra notes require a caller that preserves the original mode on retries.
  // Never infer that mode from the response or relax validation of old results.
  const includeModelReview = modelReview===true && mode==="model" && request.mode==="model";
  // The bridge supplies the route from the stored request that produced this
  // receipt (which may precede an interruption). Never infer it from the
  // receipt, or change the current route, tasks or consent to match history.
  if (previousMode !== undefined) {
    requireValue(previousResponse && ["local","hybrid","model"].includes(previousMode) &&
      (previousResponse.execution?.mode === undefined || previousResponse.execution.mode === previousMode),
      "incompatibleRetry");
  }
  if (previousResponse) {
    const oldRequest=previousMode===undefined?request:{...request,mode:previousMode};
    // The Java job service always supplies the saved request mode. Only old
    // direct callers lack it. In a legacy cross-mode call do not validate
    // advisory drafts as if they came from the new mode, and never reuse
    // them. All original result identities, labels and spans still undergo
    // the normal validation. With an explicit previousMode there is no exception.
    if(previousMode===undefined && previousResponse.execution?.mode!==undefined &&
      previousResponse.execution.mode!==request.mode && previousResponse.editableDraft){
      const candidate={...previousResponse};
      delete candidate.editableDraft;
      delete candidate.partialSpeechReview;
      validateResponse(oldRequest,candidate);
    }else validateResponse(oldRequest,previousResponse);
  }
  const layers = Object.fromEntries(
    taskTypes.map((task) => [
      task,
      previousResponse?.layers?.[task]?.status === "success"
        ? structuredClone(previousResponse.layers[task])
        : {
            taskType: task,
            selectionReason: requestedTasks.includes(task)
              ? "requested"
              : effectiveTasks.includes(task)
                ? "dependency"
                : "notRequested",
            status: "notRequested",
            // Keep the prior attempt history immutable even for a failed layer.
            attempts: structuredClone(previousResponse?.layers?.[task]?.attempts || []),
            result: null,
            error: null,
          },
    ]),
  );
  // One additional request per opted-in job, shared by all concurrent chunks.
  const freshRetryBudget = (mode === "hybrid" || mode === "model") && retryAutoRepair === true && request.autoRepair === true;
  let repairBudget = freshRetryBudget || (autoRepair === true && !previousResponse) ? 1 : 0;
  // In a structured record, hybrid already uses the local words and POS
  // whenever no unknown tag needs model evidence. Do not pay to regenerate
  // a pair that will be discarded. Ordinary prose still gets the model's
  // first opinion: plausible, fully grounded HanLP tags can be wrong.
  const initialRetained = layers.segmentation.result?.items;
  const localFirstLayers = [];
  const eligibleLexicalPair = mode==="hybrid" && request.mode==="hybrid" && !previousResponse &&
    effectiveTasks.includes("pos") &&
    effectiveTasks.some(task=>!["segmentation","pos","keywords","paragraphs"].includes(task)) &&
    localNlp?.stages?.tokens==="ready" && hanlpStageUsable(localNlp,"tokens");
  let lexicalReceipt;
  async function checkedLexicalPair() {
    if(!eligibleLexicalPair) return null;
    if(lexicalReceipt!==undefined) return lexicalReceipt;
    lexicalReceipt=null;
    const localRequest={...request,mode:"local",
      tasks:requestedTasks.filter(task=>task==="segmentation" || task==="pos")};
    try {
      const receipt=await annotate(localRequest,null,{mode:"local",localNlp,useCache:false});
      validateResponse(localRequest,receipt);
      const words=receipt.layers.segmentation.result?.items,tags=receipt.layers.pos.result?.items;
      if(receipt.status!=="success" || receipt.execution.networkCalls!==0 || !words?.length ||
         tags?.length!==words.length || tags.some(item=>item.label==="X")) return null;
      const edges=new Set([0]);
      let offset=0;
      for(const {segment} of graphemeSegmenter.segment(request.text)) {
        offset+=Array.from(segment).length;edges.add(offset);
      }
      if(words.every(item=>item.spans.length===1 && edges.has(item.spans[0].start) && edges.has(item.spans[0].end)))
        lexicalReceipt=receipt;
    } catch { /* Leave both remote unless an entire source-bound pair is valid. */ }
    return lexicalReceipt;
  }
  if(eligibleLexicalPair && structuredRecord(request.text) && await checkedLexicalPair()) {
    for(const task of ["segmentation","pos"]) {
      layers[task]=lexicalReceipt.layers[task];
      localFirstLayers.push(task);
    }
  }
  const pending = effectiveTasks.filter(
      (task) => layers[task].status !== "success",
    ),
    remoteTasks = mode === "local" ? [] : pending.filter((task) => task !== "paragraphs");
  const isolatedProofread = !localFirstLayers.length && remoteTasks.length === 1 && remoteTasks[0] === "errors" &&
    config?.id === "aliyun" && config.model === "deepseek-v4.1-flash" &&
    config.jsonMode !== false && config.baseUrl?.replace(/\/$/, "") === "https://dashscope.aliyuncs.com/compatible-mode/v1";
  if (remoteTasks.length) validateProvider(config);
  const judgment = pending.some(task => task === "ner" || assertionTasks.has(task))
    ? judgmentReconciler(request.text, mode) : null;
  const caseRecord = mode === "hybrid" && isCaseRecord(request.text);
  const align = mode !== "model" && structuredRecord(request.text);
  const separateClaims = mode==="model" && judgment && structuredRecord(request.text);
  const javaEntityRows = hanlpRows(localNlp);
  let verifiedLocalNer;
  function localEntityItems(evidence, completeLocal = false) {
    let items = localItems("ner",request.text,evidence);
    if (align || completeLocal) items = reconcileEntities(request.text,items,[],[]);
    if (judgment) items = judgment("ner",items);
    return align ? recordEntities(request.text,items) : items;
  }
  // Use the same document-level filtering as the local path. An untrusted
  // hint alone is not enough to rescue an unsupported model label.
  function recordProof() {
    if (mode !== "hybrid" || previousResponse?.entityReview ||
        !hanlpStageUsable(localNlp,"rows")) return [];
    if (!verifiedLocalNer) {
      try {
        verifiedLocalNer = localEntityItems(localNlp);
      } catch { verifiedLocalNer = []; }
    }
    return verifiedLocalNer;
  }
  function repairAnchoredLabels(entities, chunk) {
    if (mode !== "hybrid" || !entities.raw.length || !entities.rejected ||
        entities.rejected !== entities.issues.invalidLabel ||
        entities.rejected !== entities.labelRejectsWithLocalAnchor.length) return null;
    const proof = recordProof();
    const institutions = align ? [] : organizationHints(request.text);
    const accepted = convertItems("ner",entities.raw,chunk.text);
    const additions = [];
    for (const [start,end] of entities.labelRejectsWithLocalAnchor) {
      let label;
      for (const base of chunk.starts) {
        const matches = proof.filter(r=>r.spans[0].start===base+start && r.spans[0].end===base+end);
        if (matches.length!==1 || (label && label!==matches[0].label)) return null;
        label = matches[0].label;
        // Outside a court record, only independently delimited organization
        // names with identical HanLP type and offsets qualify for repair.
        if (!align && (label!=="ORGANIZATION" ||
            !institutions.some(r=>r.start===base+start && r.end===base+end) ||
            !javaEntityRows?.some(r=>r[0]===base+start && r[1]===base+end && r[2]===label))) return null;
      }
      const itemText = Array.from(chunk.text).slice(start,end).join("");
      if (accepted.some(r=>r.spans[0].start<end && start<r.spans[0].end)) return null;
      const occurrence = positions(chunk.text,itemText).indexOf(start);
      if (occurrence<0) return null;
      if (!additions.some(r=>r.itemText===itemText && r.occurrence===occurrence))
        additions.push({itemText,label,occurrence});
    }
    return [...entities.raw,...additions];
  }
  const parts = Object.fromEntries(remoteTasks.map((task) => [task, []])),
    failures = {};
  const counters = {
    networkCalls: 0,
    ...(localFirstLayers.length ? { localFirstLayers } : {}),
    repairCalls: 0,
    repairedChunkLayers: 0,
    discardedNegatedAssertions: 0,
    discardedConditionalAssertions: 0,
    discardedDocumentAssertions: 0,
    localCacheHits: 0,
    chunks: 0,
    promptTokens: 0,
    completionTokens: 0,
    cachedTokens: 0,
    usageKnown: true,
    cacheUsageKnown: true,
    cacheRepairs: 0,
  };
  const requestIds = new Set(),
    resolvedModels = new Set();
  function accountUsage(log) {
    counters.usageKnown &&=
      Number.isSafeInteger(log?.promptTokens) &&
      Number.isSafeInteger(log?.completionTokens);
    counters.cacheUsageKnown &&= Number.isSafeInteger(log?.cachedTokens);
    for (const field of ["promptTokens", "completionTokens", "cachedTokens"])
      if (Number.isSafeInteger(log?.[field]) && log[field] >= 0)
        counters[field] += log[field];
    if (log?.providerRequestId) requestIds.add(log.providerRequestId);
    if (log?.resolvedModel) resolvedModels.add(log.resolvedModel);
  }
  // Whole-source map, built at most once and only when a pure-model token
  // layer needs validation. Previously a byte-for-byte match could still cut
  // an extended grapheme (e + combining mark, or pieces of one ZWJ emoji).
  let modelTokenEdges, modelSource;
  function ensureModelTokenEdges() {
    if (!modelTokenEdges) {
      modelSource=Array.from(request.text);
      modelTokenEdges=new Uint8Array(modelSource.length+1);
      modelTokenEdges[0]=1;
      let edge=0;
      for(const {segment} of graphemeSegmenter.segment(request.text)) {
        edge+=Array.from(segment).length;
        modelTokenEdges[edge]=1;
      }
    }
  }
  function initialGraphemes(chunk) {
    return firstSourceGraphemes(chunk.text,graphemeSegmenter,(start,end,source)=>{
      ensureModelTokenEdges();
      // A trimmed/deduplicated chunk may occur at different global offsets.
      // Each copy must contain exactly this one complete source grapheme.
      return chunk.starts.every(base=>modelTokenEdges[base+start]===1 &&
        modelTokenEdges[base+end]===1 && !modelTokenEdges.subarray(base+start+1,base+end).includes(1) &&
        modelSource.slice(base+start,base+end).join("")===source);
    });
  }
  function modelTokenEdgesValid(items, starts=[0], collect) {
    if (mode !== "model") return true;
    ensureModelTokenEdges();
    let ok=true;
    for(const base of starts) for(const item of items) for(const {start,end} of item.spans) {
      for(const offset of [start,end]) {
        if(modelTokenEdges[base+offset]===1) continue;
        if(!collect) return false;
        ok=false;
        // Only source-derived, literal and position-bound data, never the bad
        // model surface, a guessed tag or replacement tokenization.
        if(collect.units.length>=3) return false;
        let lo=base+offset,hi=lo;
        if(lo<0 || hi>=modelTokenEdges.length) continue;
        while(lo>0 && !modelTokenEdges[lo] && hi-lo<=32) lo--;
        while(hi<modelTokenEdges.length && !modelTokenEdges[hi] && hi-lo<=32) hi++;
        if(hi-lo<=32 && lo>=base) {
          const a=lo-base,z=hi-base,grapheme=modelSource.slice(lo,hi).join("");
          const src=collect.src??=Array.from(collect.text);
          if(z<=src.length && src.slice(a,z).join("")===grapheme &&
              !collect.units.some(u=>u.start===a && u.end===z) &&
              starts.every(s=>modelTokenEdges[s+a] && modelTokenEdges[s+z] &&
                !modelTokenEdges.subarray(s+a+1,s+z).includes(1)))
            collect.units.push({start:a,end:z,source:grapheme});
        }
      }
    }
    return ok;
  }
  // History is immutable. An old partial-grapheme segmentation cannot become
  // a valid POS dependency just because the model echoes a matching tag count.
  const badFixedModelPos = mode==="model" && pending.includes("pos") &&
    layers.segmentation.result && !modelTokenEdgesValid(layers.segmentation.result.items);
  const
    // Bound dense joint output before a request is made. Truncated calls
    // remain explicit failures when no safe, affordable repair is available.
    tokenBudget = config?.maxOutputTokens || 8192,
    // The same source/config must have the same boundaries across task selections.
    // Dense eleven-layer output reserves 24 tokens per code point, independently of task selection.
    chunkLimit = chunkLimitFor(tokenBudget),
    retained = initialRetained,
    groups = remoteTasks.length ? planChunks(chunks(request.text, chunkLimit, retained), retained, useCache) : [],
    totalChunks = groups.reduce((sum, group) => sum + group.starts.length, 0);
  // planChunks already groups by text AND retained tokens. If the same
  // text has another tokenization, do not let it replace the first POS cache.
  if (useCache && retained && remoteTasks.includes("pos")) {
    const seenText = new Set();
    for (const group of groups) {
      if (seenText.has(group.text)) group.alternatePos = true;
      seenText.add(group.text);
    }
  }
  counters.uniqueChunks = groups.length;
  if (mode === "hybrid" && localNlp && remoteTasks.some(usesMentions)) {
    counters.localNlp = { engine: localNlp.engine, hit: !!localNlp.hit, offered: 0 };
    if (localNlp.uie) counters.localNlp.uie = {state:localNlp.uie.state, offered:0};
  }
  counters.reusedLayers = 0;
  counters.requestedLayers = totalChunks * remoteTasks.length;
  onProgress({
    event: "progress",
    taskType: "joint",
    status: "running",
    layer: null,
    phase: "cache",
    completedChunks: 0,
    totalChunks,
  });
  for(const task of localFirstLayers)
    onProgress({event:"progress",taskType:task,status:"success",layer:layers[task],phase:"validating"});
  // For the initial hybrid job, with or without automatic repair, prepare
  // the exact independent local-only result BEFORE any remote/cache work.
  // It remains in this invocation, not in business layers or provider cache,
  // until every observed initial/repair NER attempt proves wholly absent.
  const trackNerEvidence = smarkEnv("HYBRID_NER_RECOVERY") !== "0" &&
    mode==="hybrid" && request.mode==="hybrid" && !previousResponse &&
    remoteTasks.includes("ner") && !judgment && request.text.length<=4096;
  // This second admission path is intentionally separate from the old
  // wholly-absent recovery (which still excludes court records). It requires
  // a freshly authorized repair and exact ready local-only evidence.
  const trackNerReference = smarkEnv("HYBRID_NER_RECOVERY") !== "0" &&
    mode==="hybrid" && request.mode==="hybrid" && !previousResponse &&
    autoRepair===true && request.autoRepair===true && remoteTasks.includes("ner");
  let preRemoteLocalNer=null;
  if((trackNerEvidence || trackNerReference) && javaEntityRows?.length && localNlp?.stages?.rows==="ready"){
    try {
      const beforeReq={...request,mode:"local",tasks:["ner"]};
      const frozenEvidence=structuredClone(localNlp);
      const frozen=await annotate(beforeReq,null,{mode:"local",localNlp:frozenEvidence,useCache:false});
      validateResponse(beforeReq,frozen);
      const layer=frozen.layers.ner,items=layer.result?.items;
      const anchors=new Set(javaEntityRows.map(row=>JSON.stringify(row)));
      if(layer.status==="success" && items?.length && items.length<=(trackNerReference?512:128) &&
        frozen.execution.networkCalls===0 && items.every(item=>item.spans.length===1) &&
        items.some(item=>anchors.has(JSON.stringify([item.spans[0].start,item.spans[0].end,item.label]))))
        preRemoteLocalNer=structuredClone(layer);
    }catch{/* Preparation failure never permits a replacement. */}
  }
  // A fresh mixed multi-layer job need not pay one more long model round
  // merely to resolve one uncertain sentence among many editable candidates.
  // This is a draft policy, not a success rule. Exact original sentence
  // boundaries prevent a split source unit from justifying deferred repair.
  let originalSpeechKeys;
  const speechLocalChecks=new Map();
  function enoughSpeechDraft(task,chunk,rows,code) {
    if(mode!=="hybrid" || request.mode!=="hybrid" || previousResponse ||
        !partialSpeechTasks.has(task) || !remoteTasks.some(t=>!partialSpeechTasks.has(t)) ||
        !["incompleteSentenceLabels","invalidLabel","invalidAnnotation","incompleteLayer","missingLabel","invalidEvidenceReference"].includes(code) ||
        !rows?.length) return false;
    const draft=assemblePartialSpeech(task,chunk.text,rows,[]);
    if(!draft || draft.items.length<2 || draft.missing.length!==1) return false;
    originalSpeechKeys??=new Set(sentenceRanges(request.text).map(u=>u.start+":"+u.end));
    if(!speechLocalChecks.has(task)){
      const local=localSpeechPartial(task,request.text,{...localNlp,localOnly:true},judgment)?.items??[];
      speechLocalChecks.set(task,new Map(local.map(row=>{
        const {start,end}=row.spans[0];return [start+":"+end,row.label];
      })));
    }
    const localTags=speechLocalChecks.get(task);
    // Existing independently grounded local disagreements may make several
    // units unreviewable, despite an apparently near-complete remote vector.
    // Do not defer then; the user opted in to an additional repair opportunity.
    return chunk.starts.every(base=>
      [...draft.items.map(r=>r.spans[0]),...draft.missing].every(
        ({start,end})=>originalSpeechKeys.has((base+start)+":"+(base+end))) &&
      draft.items.every(row=>{
        const {start,end}=row.spans[0],localTag=localTags.get((base+start)+":"+(base+end));
        return !localTag || localTag===row.label;
      }));
  }
  let blockedProvider = null;
  const batches = await mapBounded(groups, concurrency, async chunk => {
    const sentences = remoteTasks.some(task => usesMentions(task) || ["intent", "sentiment"].includes(task))
      ? sourceSentences(chunk.text) : [];
    const contexts = mode === "hybrid" && remoteTasks.some(usesMentions)
      ? mentionGroups(chunk, sentences, localNlp) : [{ ...chunk, hints: [] }];
    counters.uniqueChunks += contexts.length - 1;
    const variants = useCache ? cacheVariants(config) : [];
    const cachePaths = useCache ? [chunk.text, ...chunk.originals].flatMap(source =>
      variants.map(variant =>
        resolve(runtimeRoot, "annotation-cache", cacheIdentity(variant, source, isolatedProofread) + (mode === "model" ? ".model" : "") + ".json"))
    ) : [];
    const retainedPosPath = useCache && chunk.previousTokens?.length && remoteTasks.includes("pos")
      ? resolve(runtimeRoot, "annotation-cache", hash(JSON.stringify([mode === "model" ? "retained-pos-model-v1" : "retained-pos-v1", cacheIdentity(variants[0], chunk.text), chunk.previousTokens])) + ".json")
      : null;
    const posKey = chunk.alternatePos
      ? hash(JSON.stringify([mode === "model" ? "retained-pos-model-v1" : "retained-pos-v1", cacheIdentity(variants[0], chunk.text), chunk.previousTokens]))
      : null;
    if (posKey) cachePaths.unshift(retainedPosPath);
    // Additional dictionaries use their own key under the same tokenization.
    // Independent layers can still fall back to the ordinary and legacy keys.
    const results = [];
    for (const context of contexts) {
      let paths = cachePaths;
      if (useCache && results.length) {
        const key = hash(JSON.stringify(["mention-context-v1", posKey ?? cacheIdentity(variants[0], chunk.text),
          localNlp?.engine ?? "rules", context.hints]));
        paths = [resolve(runtimeRoot, "annotation-cache", key + ".json"), ...cachePaths];
      }
      let release;
      try { release = useCache ? await cacheLocker(paths[0], (config.timeoutSeconds + 30) * 1000) : null; }
      catch(error) {
        const code=mode==="hybrid" && cacheFailure(error);
        if(!code)throw error;
        // Another worker may own the cache key. Do not bypass its lock by
        // issuing duplicate billable inference; preserve other chunks and
        // let the existing independently validated local layer recover.
        counters.cacheUnavailableChunks=(counters.cacheUnavailableChunks??0)+context.starts.length;
        counters.chunks+=context.starts.length;
        results.push({valid:{},failures:Object.fromEntries(remoteTasks.map(t=>[t,code])),
          starts:context.starts,length:Array.from(context.text).length});
        onProgress({event:"progress",taskType:"joint",status:"running",phase:"chunks",layer:null,
          networkCalls:counters.networkCalls,localCacheHits:counters.localCacheHits,completedChunks:counters.chunks,totalChunks});
        continue;
      }
      try {
        results.push(await processGroup(context, paths, {}, sentences, context.hints, retainedPosPath));
      } finally {
        try { await release?.(); }
        catch(error){if(mode!=="hybrid" || !cacheFailure(error))throw error;
          counters.cacheWriteFailures=(counters.cacheWriteFailures??0)+1;}
      }
    }
    return results;
  });
  const completed = batches.flat();

  async function processGroup(chunk, cachePaths, failures, sentences, hints, retainedPosPath = null) {
    const cachePath = cachePaths[0];
    const readPathsFor = task => task === "pos" && retainedPosPath && !cachePaths.includes(retainedPosPath)
      ? [retainedPosPath, ...cachePaths] : cachePaths;
    let isolatedPosEntry = null;
    // A repeated chunk can follow different headings. Never let a bad
    // assertion lock a failed layer into an endless cache-hit retry loop.
    const cacheable = (task, items) => !judgment || !assertionTasks.has(task) || !items.length ||
      chunk.starts.every(start => judgment.cacheable(task, mergeItems(task, [{ start, items }], request.text)));
    const matchCanonical = canonicalEntityMatcher();
    const clauses = remoteTasks.some(task => assertionTasks.has(task)) ? caseClauses(chunk.text) : null;
    const semanticView = remoteTasks.includes("semantic") ? semanticSource(chunk.text) : null;
    let promote = false, review = null;
    const assertionChecks = {};
    // A normalized cache row has lost its original citation. Keep only
    // current, directly supplied citations until block validation finishes.
    const modelCitations = includeModelReview && totalChunks > 1
      ? {} : null;
    const partialSpeechRows = {}, partialNonSpeechRows = {}, gapEvidence = {};
    const candidates = new Map();
    let cacheReadFailure=false;
    async function readEntry(path) {
      if (candidates.has(path)) return candidates.get(path);
      let entry = {};
      try {
        entry = await readJson(path, {});
      } catch (error) {
        if (mode==="hybrid" && cacheFailure(error)) {cacheReadFailure=true;entry={};}
        else if (!(error instanceof SyntaxError)) throw error;
        else counters.cacheRepairs++;
      }
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) { entry = {}; counters.cacheRepairs++; }
      candidates.set(path, entry);
      return entry;
    }
    const stored = useCache ? { ...await readEntry(cachePath) } : {};
    // Isolate indexed layers within the same locked entry. A later request
    // for POS or segmentation can still reuse their independent cached rows.
    const mentionKey = hints.length ? hash(JSON.stringify([localNlp?.engine ?? "rules", hints])) : undefined;
    if (remoteTasks.some(usesMentions) && stored.mentionKey !== mentionKey) {
      // Retain two earlier dictionaries when optional local models alternate.
      // Never share indexed rows between contexts or bypass layer validation.
      const history = Array.isArray(stored.mentionHistory) ? stored.mentionHistory : [];
      const restored = history.find(row => row && row.mentionKey === mentionKey);
      const previous = { mentionKey: stored.mentionKey, nerPinned: stored.nerPinned };
      delete stored.nerPinned;
      for (const task of taskTypes.filter(usesMentions)) {
        if (Array.isArray(stored[task])) previous[task] = stored[task];
        delete stored[task];
        if (assertionTasks.has(task)) {
          const stamp = task+"HybridMirrorVersion";
          if (stored[stamp] === 1) previous[stamp] = 1;
          delete stored[stamp];
          if (restored?.[stamp] === 1) stored[stamp] = 1;
        }
        if (Array.isArray(restored?.[task])) stored[task] = restored[task];
      }
      if (restored?.nerPinned === 1) stored.nerPinned = 1;
      stored.mentionHistory = [previous, ...history].filter(row => row && row.mentionKey !== mentionKey &&
        taskTypes.some(task => usesMentions(task) && Array.isArray(row[task]))).slice(0,2);
      candidates.set(cachePath,stored);
      if (restored) promote = true;
      stored.mentionKey = mentionKey;
    }
    // Old normalized rows lose the distinction between literal offsets and
    // IDs. Only a non-first occurrence in the same sentence could have moved.
    const pinnedWords = new Set(hints.filter(h => h.row[3] > 0).map(h => h.row[0]));
    const valid = {},
      missing = [];
    const { previousTokens } = chunk;
    for (const task of remoteTasks) {
      if (task==="pos" && badFixedModelPos) { failures.pos="retainedSegmentationMismatch"; continue; }
      for (const path of readPathsFor(task)) {
        const entry = await readEntry(path);
        if (!Array.isArray(entry[task])) continue;
        // Old normalized POS rows cannot show whether a newly recognized,
        // exactly grounded alternate representation agreed. Only recheck model POS.
        if (mode === "model" && task === "pos" && !hasModelPosEvidence(entry)) continue;
        // Pre-consensus normalized semantic rows no longer expose whether the
        // original model payload contained a second conflicting classification.
        if (task === "semantic" &&
            (mode === "model" && entry.semanticConsensusVersion !== 1 ||
             mode === "hybrid" && entry.hybridSemanticConsensusVersion !== 1)) continue;
        if (mode === "model" && assertionTasks.has(task)) {
          const version = entry[task+"QuoteVersion"];
          if (version !== 2 && (entry[task].some(mixedMirrorLayout) ||
              (version !== 1 && entry[task].some(repeatedPairLayout)))) continue;
        }
        if (mode === "hybrid" && assertionTasks.has(task) && entry[task+"HybridMirrorVersion"] !== 1 &&
            entry[task].some(mixedMirrorLayout)) continue;
        if (usesMentions(task) && entry.mentionKey !== mentionKey) continue;
        if (task === "ner" && pinnedWords.size && entry.nerPinned !== 1 &&
            entry.ner.some(row => pinnedWords.has(row?.itemText))) continue;
        try {
          let tokens = [];
          if (task === "pos") {
            tokens = convertItems("segmentation", entry.segmentation || [], chunk.text);
            const expected = previousTokens ?? valid.segmentation?.map(item => item.itemText);
            if (expected) requireValue(isDeepStrictEqual(tokens.map(item => item.itemText), expected));
          }
          let { items, raw } = convertAutomatic(task, entry[task], chunk.text, tokens);
          if (mode==="model" && (task==="segmentation" || task==="pos"))
            requireValue(modelTokenEdgesValid(items,chunk.starts),"tokenMismatch");
          if (!cacheable(task, items)) continue;
          validateCoverage(task, items, chunk.text);
          if (task === "semantic") {
            const intact = preserveSemanticNumbers(items, semanticView.numeric, chunk.text);
            if (intact !== items) {
              items = intact;
              raw = toRaw(task, items, chunk.text);
              promote = true;
            }
          }
          valid[task] = items;
          // Promote only revalidated data. Never combine stale POS with other words.
          if (path !== cachePath) {
            promote = true;
            if (task === "segmentation") {
              delete stored.pos;
              if (mode === "model") {
                delete stored.posEvidenceVersion;
                delete stored.posEvidenceRows;
              }
              if (Array.isArray(entry.pos) && (mode !== "model" || hasModelPosEvidence(entry))) {
                try {
                  convertItems("pos", entry.pos, chunk.text, items);
                  stored.pos = entry.pos;
                  if (mode === "model") {
                    stored.segmentation = raw;
                    stampModelPosEvidence(stored);
                  }
                } catch { /* A bad companion cannot invalidate good words. */ }
              }
            }
          }
          const externalRetainedPos = task === "pos" && path === retainedPosPath && path !== cachePath &&
            !(Array.isArray(stored.segmentation) && isDeepStrictEqual(stored.segmentation.map(row => row?.itemText), entry.segmentation?.map(row => row?.itemText)));
          if (!externalRetainedPos) {
            stored[task] = raw;
            if (mode === "model" && task === "semantic") stored.semanticConsensusVersion = 1;
            if (mode === "hybrid" && task === "semantic") stored.hybridSemanticConsensusVersion = 1;
            if (mode === "model" && assertionTasks.has(task)) stored[task+"QuoteVersion"] = 2;
            if (mode === "hybrid" && assertionTasks.has(task)) stored[task+"HybridMirrorVersion"] = 1;
            if (task === "pos") {
              stored.segmentation = entry.segmentation;
              if (mode === "model") stampModelPosEvidence(stored);
            }
          }
          break;
        } catch { /* Revalidate the next exact source variant before a remote call. */ }
      }
      if (!valid[task]) missing.push(task);
    }
    if (Object.keys(valid).length) {
      counters.localCacheHits++;
      counters.reusedLayers += Object.keys(valid).length;
      if (useCache)
        try{await recordCacheHit(config,Object.keys(valid),request.requestId,chunk.text);}
        catch(error){if(mode!=="hybrid"||!cacheFailure(error))throw error;
          counters.cacheWriteFailures=(counters.cacheWriteFailures??0)+1;}
    }
    if(cacheReadFailure){
      // A cache read I/O fault is not a known miss. Keep verified siblings,
      // but do not spend on an inference whose prior receipt is unreadable.
      for(const task of missing)failures[task]="cacheUnavailable";
      missing.length=0;
      counters.cacheUnavailableChunks=(counters.cacheUnavailableChunks??0)+chunk.starts.length;
    }
    let receivedPayload = false;
    // A failed/missing/ambiguous/cached attempt is unsafe by default. Each
    // remote NER attempt is recorded once and never overwritten by repair.
    const nerAttemptHistory=[];
    const brokenGraphemes=[];
    const initialConflicts = new Map();
    let repairNerReferences = false;
    for (let attempted = missing, repair = false; attempted.length;) {
      const retainedTokens =
        previousTokens ?? valid.segmentation?.map((item) => item.itemText);
      // Fixed segmentation lets the existing POS-only prompt return compact posLabels.
      const modelTasks = [...attempted];
      if (attempted.includes("pos") && !modelTasks.includes("segmentation") && !retainedTokens?.length)
        modelTasks.unshift("segmentation");
      const nerAttempt=(trackNerEvidence || trackNerReference) && modelTasks.includes("ner") ?
        {phase:repair?"repair":"initial",startedAt:new Date().toISOString(),finishedAt:null,
          allAbsent:false,rejected:0,barrier:false,referenceConflicts:0,acceptedRows:0,reason:null,targetedReferenceRepair:repair && repairNerReferences} : null;
      if(nerAttempt)nerAttemptHistory.push(nerAttempt);
      let reply = null;
      if (modelTasks.length && blockedProvider) {
        for (const task of attempted) failures[task] = blockedProvider;
      } else if (modelTasks.length) {
        counters.networkCalls++;
        onProgress({
          event: "progress",
          taskType: "joint",
          status: "running",
          phase: repair ? "repair" : "inference",
          layer: null,
          completedChunks: counters.chunks,
          totalChunks,
          networkCalls: counters.networkCalls,
          localCacheHits: counters.localCacheHits,
        });
        try {
          const includeSentences = modelTasks.some(task => usesMentions(task) || ["intent", "sentiment"].includes(task));
          const literalNerRepair=repair && repairNerReferences && !modelTasks.some(t=>t!=="ner" && usesMentions(t));
          const mentions = !literalNerRepair && modelTasks.some(usesMentions) ? hints.map(h => h.row) : [];
          if (counters.localNlp) counters.localNlp.offered += mentions.length;
          if (counters.localNlp?.uie && mentions.length)
            counters.localNlp.uie.offered += hints.filter(h=>h.source==="uie").length;
          const semanticSegments = modelTasks.includes("semantic") ? semanticView.segments : [];
          // Only an original pure-model call that needs new token boundaries.
          // Fixed-word, previous-job and repair requests keep their old wire.
          const sourceGraphemes=!repair && !previousResponse && mode==="model" &&
            !retainedTokens?.length && modelTasks.includes("segmentation") ? initialGraphemes(chunk) : undefined;
          reply = await providerCall(config, chunk.text, modelTasks, {
            jobId: request.requestId,
            ...(isolatedProofread ? { isolatedProofread: true } : {}),
            ...(sourceGraphemes ? {sourceGraphemes} : {}),
            ...(repair && mode==="model" && brokenGraphemes.length &&
                modelTasks.some(task=>task==="segmentation" || task==="pos")
              ? {graphemeFeedback:{units:brokenGraphemes}} : {}),
            ...(mentions.length ? { mentions } : {}),
            ...(repair && repairNerReferences && modelTasks.includes("ner") ? { nerReferenceRepair:true } : {}),
            ...(clauses && modelTasks.some(task => assertionTasks.has(task)) ?
              {caseClauses:Object.fromEntries(Object.entries(clauses).map(([id,row])=>[id,row.itemText]))} : {}),
            ...(includeSentences && sentences.length ? { sentences: sentences.map(({ itemText }) => itemText) } : {}),
            ...(semanticSegments.length ? { semanticSegments: semanticSegments.map(({ itemText }) => itemText) } : {}),
            ...(attempted.includes("pos") && retainedTokens?.length
              ? { segmentation: retainedTokens }
              : {}),
          });
          receivedPayload = true;
          accountUsage(reply.log);
          // Checking a companion does not change a segmentation-only response.
          const optionalModelPos = mode === "model" && modelTasks.includes("segmentation") &&
            !remoteTasks.includes("pos") && useCache ? readModelPos(reply.payload,chunk.text) : null;
          // Without independently bound agreement, leave an unparsed redundant
          // reply on its legacy punctuation path rather than promoting SYM.
          let preserveModelSymbols = mode === "model" &&
            (hasSingleModelPosStream(reply.payload) || Boolean(optionalModelPos && !optionalModelPos.error));
          let chunkTokens = [];
          if (modelTasks.includes("segmentation") || modelTasks.includes("pos")) {
            try {
              const adapted = mode === "model" && attempted.includes("pos")
                ? readModelPos(reply.payload, chunk.text, retainedTokens,
                    request.mode==="model" && !previousResponse && !repair && attempted.includes("segmentation")) : null;
              if (adapted) {
                reply.payload.tokens = adapted.tokens;
                if (adapted.error) failures.pos = adapted.error;
                else preserveModelSymbols = true;
              } else {
                const labels = reply.payload.posLabels;
                if (retainedTokens?.length && reply.payload.segmentation !== undefined)
                  requireValue(isDeepStrictEqual(reply.payload.segmentation, retainedTokens), "retainedSegmentationMismatch");
                if (retainedTokens?.length && Array.isArray(labels)) {
                  requireValue(labels.length === retainedTokens.length, "posCountMismatch");
                  // A matching count alone does not prove the same word boundaries.
                  // Check any echoed words and tags before replacing them with the fixed words.
                  const echoed = reply.payload.tokens;
                  if (echoed !== undefined) {
                    requireValue(Array.isArray(echoed) && echoed.length === retainedTokens.length &&
                      echoed.every((pair, i) => Array.isArray(pair) && pair[0] === retainedTokens[i]),
                      "retainedSegmentationMismatch");
                    requireValue(echoed.every(([word, label], i) =>
                      label === undefined || normalizePos(word, label) === normalizePos(word, labels[i])), "invalidPos");
                  }
                  reply.payload.tokens = retainedTokens.map((word, index) => [word, labels[index]]);
                } else {
                  const separateWords = reply.payload.segmentation;
                  const tuples = reply.payload.tokens ?? (Array.isArray(separateWords) && separateWords.every((word) => typeof word === "string")
                    ? separateWords.map((word, index) => [word, Array.isArray(labels) && labels.length === separateWords.length ? labels[index] : undefined])
                    : undefined);
                  reply.payload.tokens = groundTokens(tuples, chunk.text, {
                    canonical: !retainedTokens?.length, preserveModelSymbols,
                  });
                }
              }
              if (attempted.includes("pos") && retainedTokens?.length)
                requireValue(
                  isDeepStrictEqual(
                    reply.payload.tokens.map((tuple) => tuple[0]),
                    retainedTokens,
                  ),
                  "retainedSegmentationMismatch",
                );
              if (modelTasks.includes("pos") && !modelTasks.includes("segmentation")) {
                chunkTokens = convertItems("segmentation", retainedTokens.map(itemText => ({ itemText })), chunk.text);
              }
            } catch (error) {
              if (attempted.includes("segmentation")) failures.segmentation = error.code || "tokenMismatch";
              failures.pos = error.code || "dependencyFailed";
              reply.payload.tokens = [];
            }
          }
          for (const task of modelTasks.sort(
            (a, b) => taskTypes.indexOf(a) - taskTypes.indexOf(b),
          )) {
            // A preprocessing failure must not turn into an empty POS cache hit.
            if (failures[task]) {
              const keepPrimaryPos = task === "pos" && !modelTasks.includes("segmentation") && retainedTokens?.length &&
                !(Array.isArray(stored.segmentation) && isDeepStrictEqual(stored.segmentation.map(row => row?.itemText), retainedTokens));
              if (attempted.includes(task) && !keepPrimaryPos) delete stored[task];
              continue;
            }
            try {
              let raw, originalClaims, locallyRepaired = false;
              if (task === "ner") {
                if(nerAttempt && reply.payload.ner!==undefined &&
                    (!Array.isArray(reply.payload.ner) || reply.payload.ner.length))nerAttempt.barrier=true;
                let entities = groundEntities(reply.payload.ner, chunk.text, sentences, literalNerRepair ? [] : hints,
                  trackNerEvidence ? request.text : null);
                if (!literalNerRepair && mode==="hybrid" && request.mode==="hybrid" &&
                    localNlp?.stages?.rows==="ready" && entities.issues.conflictingEntityReference &&
                    entities.rejected===entities.issues.conflictingEntityReference) {
                  const fixed=repairHybridEntityOrdinals(reply.payload.ner,chunk,sentences,hints,javaEntityRows);
                  if (fixed && fixed.changes===entities.rejected) {
                    const checked=groundEntities(fixed.rows,chunk.text,sentences,hints);
                    if (!checked.error && checked.raw.length) {
                      entities=checked;
                      locallyRepaired=true; // Local proof must never enter a remote-only cache.
                      counters.anchoredNerOrdinalRepairs=(counters.anchoredNerOrdinalRepairs??0)+fixed.changes*chunk.starts.length;
                    }
                  }
                }
                if (nerAttempt && trackNerReference) {
                  nerAttempt.acceptedRows=entities.raw.length;
                  nerAttempt.reason=entities.error || (entities.raw.length?"valid":"emptyLayer");
                  if (entities.error==="conflictingEntityReference" &&
                      entities.rejected===entities.issues.conflictingEntityReference)
                    nerAttempt.referenceConflicts=entities.rejected;
                }
                if (repair && repairNerReferences && !entities.raw.length &&
                    (!entities.error || literalNerRepair && entities.error==="invalidEntityReference")) {
                  // An empty second response cannot erase a real unresolved reference.
                  failures.ner="conflictingEntityReference";
                  delete stored.ner;
                  continue;
                }
                if(nerAttempt){
                  // Prove every raw row wholly absent; no normalization,
                  // error rewriting or later repair can launder a real row.
                  nerAttempt.allAbsent=entities.error==="sourceMismatch" && entities.raw.length===0 &&
                    Number.isSafeInteger(entities.rejected) && entities.rejected>0 &&
                    Object.keys(entities.issues).length===1 &&
                    entities.issues.sourceMismatch===entities.rejected &&
                    entities.whollyUnanchoredLiteralRejects===entities.rejected;
                  nerAttempt.rejected=nerAttempt.allAbsent?entities.rejected:0;
                  if(nerAttempt.allAbsent)nerAttempt.barrier=false;
                }
                const patched = entities.error && repairAnchoredLabels(entities,chunk);
                raw = patched || entities.raw;
                if (patched) {
                  locallyRepaired = true;
                  counters.restoredEntityLabels = (counters.restoredEntityLabels ?? 0) +
                    (patched.length-entities.raw.length)*chunk.starts.length;
                } else if (entities.error) {
                  // Preserve only verified rows for explicit manual review.
                  // A failed repair with no grounded rows cannot erase useful review
                  // evidence from the first attempt. Do not merge competing attempts.
                  if (raw.length || !review?.items.length) {
                    review = {
                      items: convertItems("ner", raw, chunk.text),
                      rejected: entities.rejected, issues: entities.issues, labelRejectsWithLocalAnchor: entities.labelRejectsWithLocalAnchor,
                      // Local-only suggestions never enter a successful layer or the provider cache.
                      local: raw.length ? [] : convertItems("ner", hints.map(({ row, occurrence }) =>
                        ({ itemText: row[0], label: row[1], occurrence })), chunk.text),
                    };
                  }
                  // A second position/reference error does not erase the
                  // initial conflict. Retain its actual cause in the journal.
                  const positionErrors=["conflictingEntityReference","invalidEntityReference","ambiguousEntityReference",
                    "invalidOccurrence","invalidSentenceIndex","sourceMismatch"];
                  const stillUnresolved=repair && repairNerReferences &&
                    Object.keys(entities.issues).every(code=>positionErrors.includes(code));
                  if(mode==="hybrid" && request.mode==="hybrid"){
                    try{(partialNonSpeechRows.ner??=[]).push(...convertItems("ner",entities.raw,chunk.text));}catch{}
                  }
                  failures.ner = stillUnresolved ? "conflictingEntityReference" : entities.error;
                  delete stored.ner;
                  continue;
                }
              } else if (task === "semantic") {
                raw = semanticCandidate(reply.payload,chunk.text,sentences,semanticView,clauses,mode === "model");
              } else if (task === "pos") raw = posCandidate(reply.payload,preserveModelSymbols,mode === "model");
              else raw = candidate(task, reply.payload, sentences, semanticSegments, semanticView?.numeric.length ? semanticView.legacy : null, clauses, mode === "model");
              if (task === "keywords") raw = groundKeywords(raw, chunk.text, matchCanonical);
              if (["sentiment", "intent", "semantic"].includes(task))
                raw = groundOrdered(raw, chunk.text);
              if (mode === "hybrid" && judgment && assertionTasks.has(task)) {
                // A hypothetical can repeat both actors and otherwise veto
                // a different factual sentence before role resolution.
                const startCount = raw.length;
                raw = raw.filter(item => item.sentenceIndex === undefined || !reportedCondition(item.itemText));
                counters.discardedConditionalAssertions += startCount - raw.length;
                requireValue(!startCount || raw.length, "reportedConditionOnly");
              }
              let discarded = 0;
              if (assertionTasks.has(task)) {
                if (modelCitations) originalClaims = raw;
                raw = raw.flatMap(item => {
                  try {
                    const grounded = groundRelation(item, chunk.text, sentences, hints, matchCanonical,
                      judgment, Boolean(clauses && judgment),mode === "model");
                    if (separateClaims) convertAutomatic(task,[grounded],chunk.text,chunkTokens);
                    return [grounded];
                  } catch (error) {
                    // Independently proposed clause actors must occur in that
                    // clause. Never relocate a failed reference to another row.
                    const independent = separateClaims && item.sentenceIndex!==undefined;
                    if (!judgment || (!independent && typeof item.sentenceIndex !== "string") ||
                        !["invalidEvidenceReference","ambiguousRole"].includes(error.code)) throw error;
                    discarded++;
                    return [];
                  }
                });
                if (discarded) {
                  const counts = counters.discardedClauseCandidates ??= {};
                  counts[task] = (counts[task] ?? 0) + discarded * chunk.starts.length;
                }
              }
              let { items, raw: validated, excluded=0, hypothetical=0, documentary=0 } = convertAutomatic(task, raw, chunk.text, chunkTokens);
              if (task==="errors") {
                // A successful scan can find no edits. Do not offer a
                // no-op or spacing-only change as a spelling correction.
                const before=items.length;
                items=items.filter(row=>row.itemText!==row.suggestion &&
                  (row.label==="PUNCTUATION" || row.itemText.replace(/\s+/gu,"")!==row.suggestion.replace(/\s+/gu,"")));
                if (items.length!==before) {
                  counters.ignoredNoOpEdits=(counters.ignoredNoOpEdits??0)+(before-items.length)*chunk.starts.length;
                  validated=toRaw(task,items,chunk.text);
                }
              }
              counters.discardedNegatedAssertions += excluded;
              counters.discardedConditionalAssertions += hypothetical;
              counters.discardedDocumentAssertions += documentary;
              if (mode==="model" && (task==="segmentation" || task==="pos")) {
                const collect=!repair && repairBudget>0 ? {text:chunk.text,units:brokenGraphemes} : null;
                if (!modelTokenEdgesValid(items,chunk.starts,collect)) {
                  requireValue(false,"tokenMismatch");
                }
              }
              if (task === "segmentation") {
                chunkTokens = items;
                stored.segmentation = raw;
              }
              validateCoverage(task, items, chunk.text);
              if (task === "semantic") {
                const intact = preserveSemanticNumbers(items, semanticView.numeric, chunk.text);
                if (intact !== items) { items = intact; validated = toRaw(task, items, chunk.text); }
              }
              valid[task] = items;
              if (originalClaims && items.length && !discarded && !excluded && !hypothetical && !documentary)
                modelCitations[task] = originalClaims.slice(0, assertionDiagnosticLimit);
              // A targeted second prompt is not equivalent to the ordinary first-call cache key.
              const referenceRepairOutput = repair && repairNerReferences && task==="ner";
              if (!referenceRepairOutput && !locallyRepaired && !discarded && (!useCache || cacheable(task, items))) {
                const separateRetainedPos = task === "pos" && !modelTasks.includes("segmentation") && retainedTokens?.length &&
                  retainedPosPath && retainedPosPath !== cachePath &&
                  !(Array.isArray(stored.segmentation) && isDeepStrictEqual(stored.segmentation.map(row => row?.itemText), retainedTokens));
                if (separateRetainedPos) {
                  isolatedPosEntry = {
                    segmentation: retainedTokens.map(itemText => ({ itemText })),
                    pos: validated,
                  };
                  if (mode === "model") stampModelPosEvidence(isolatedPosEntry);
                } else {
                  stored[task] = validated;
                  if (task === "pos" && !modelTasks.includes("segmentation") && retainedTokens?.length) {
                    stored.segmentation = retainedTokens.map(itemText => ({ itemText }));
                  }
                  if (mode === "model" && task === "pos") stampModelPosEvidence(stored);
                }
                if (mode === "model" && task === "semantic") stored.semanticConsensusVersion = 1;
                if (mode === "hybrid" && task === "semantic") stored.hybridSemanticConsensusVersion = 1;
                if (mode === "model" && assertionTasks.has(task)) stored[task+"QuoteVersion"] = 2;
                if (mode === "hybrid" && assertionTasks.has(task)) stored[task+"HybridMirrorVersion"] = 1;
              }
              else {
                const keepPrimaryPos = task === "pos" && !modelTasks.includes("segmentation") && retainedTokens?.length &&
                  !(Array.isArray(stored.segmentation) && isDeepStrictEqual(stored.segmentation.map(row => row?.itemText), retainedTokens));
                if (!keepPrimaryPos) delete stored[task];
              }
            } catch (error) {
              failures[task] = error.code || "invalidAnnotation";
              if(includeModelReview && partialSpeechTasks.has(task)){
                try{
                  if(failures[task]==="invalidEvidenceReference"){
                    const conflicts=[];
                    partialSpeechRows[task]=indexedSentenceReview(task,reply.payload,chunk.text,conflicts);
                    if(conflicts.length)gapEvidence[task]={conflicts};
                  }else if(failures[task]==="missingLayer" && reply.payload &&
                      typeof reply.payload==="object" && !Array.isArray(reply.payload) &&
                      ![task,task+"Labels",task+"_labels"].some(k=>Object.hasOwn(reply.payload,k))){
                    gapEvidence[task]={absent:true};
                  }
                }catch{/* A diagnostic must not change the original failure. */}
              }
              if(mode==="hybrid" && request.mode==="hybrid" && partialSpeechTasks.has(task)){
                // Preserve independently anchored rows from partial or malformed
                // sentence labels, but never relax the automatic coverage gate.
                try{const rows=modelPartialSpeech(task,reply.payload,chunk.text);
                  if(rows.length)(partialSpeechRows[task]??=[]).push(...rows);
                }catch{/* Draft-only recovery cannot change a failed receipt. */}
              }
              if(mode==="hybrid" && request.mode==="hybrid" && nonSpeechTasks.has(task)){
                // Preserve individually grounded candidates, never publish
                // them as a complete layer and never write them to remote cache.
                try{
                  let rows=[];
                  if(task==="semantic"){
                    rows=modelPartialSemantic(reply.payload,chunk.text,semanticView?.segments);
                  }else if(["relations","events","errors","keywords"].includes(task) && Array.isArray(reply.payload[task])){
                    for(const row of reply.payload[task].slice(0,128)){
                      try{
                        let values=candidate(task,{...reply.payload,[task]:[row]},sentences,[],null,clauses,false);
                        if(assertionTasks.has(task)){
                          if(judgment && values.some(item=>reportedCondition(item.itemText)))continue;
                          values=values.map(item=>groundRelation(item,chunk.text,sentences,hints,matchCanonical,judgment,Boolean(clauses && judgment),false));
                        }
                        rows.push(...convertAutomatic(task,values,chunk.text,chunkTokens).items);
                      }catch{/* Failed row stays manual, not an asserted fact. */}
                    }
                  }
                  if(rows.length)(partialNonSpeechRows[task]??=[]).push(...rows);
                }catch{/* Review must not affect job integrity. */}
              }
              if(assertionTasks.has(task)) {
                const notes=assertionDiagnostics(task,reply.payload,chunk.text,sentences,hints,mode === "hybrid" && judgment,clauses,mode === "model",includeModelReview);
                if(notes) assertionChecks[task]=notes;
              }
              const keepPrimaryPos = task === "pos" && !modelTasks.includes("segmentation") && retainedTokens?.length &&
                !(Array.isArray(stored.segmentation) && isDeepStrictEqual(stored.segmentation.map(row => row?.itemText), retainedTokens));
              if (attempted.includes(task) && !keepPrimaryPos) delete stored[task];
            }
          }
          if (useCache && valid.segmentation && attempted.includes("segmentation") && !remoteTasks.includes("pos")) {
            // tokens already carry UD tags. Cache only a validated companion layer;
            // do not expose unrequested POS in this response or reuse stale tags.
            delete stored.pos;
            try {
              requireValue(!optionalModelPos?.error, optionalModelPos?.error || "invalidPos");
              if (optionalModelPos) requireValue(isDeepStrictEqual(optionalModelPos.tokens.map(row=>row[0]),
                valid.segmentation.map(item=>item.itemText)), "retainedSegmentationMismatch");
              const tags = posCandidate(optionalModelPos ? {tokens:optionalModelPos.tokens} : reply.payload,preserveModelSymbols,mode === "model");
              convertItems("pos", tags, chunk.text, valid.segmentation);
              stored.pos = tags;
              if (mode === "model") stampModelPosEvidence(stored);
            } catch {
              // Missing/invalid optional tags must not invalidate correct segmentation.
            }
          }
        } catch (error) {
          if (["providerAuthentication", "providerRateLimited"].includes(error.code))
            blockedProvider = error.code;
          for (const task of attempted)
            failures[task] = error.code || "providerUnavailable";
          if (!reply) accountUsage(error.log);
        }
      }
      if(nerAttempt){
        nerAttempt.finishedAt=new Date().toISOString();
        nerAttempt.outcome=failures.ner ?? (valid.ner?"success":null);
        nerAttempt.reason??=failures.ner ?? null;
      }
      if (repair) {
        // A valid corrected reply may replace the original claim. A missing
        // or broken retry must not erase its conflict and enable local rescue.
        for (const [task,code] of initialConflicts) {
          if (valid[task]?.length && !failures[task]) continue;
          delete valid[task]; delete stored[task];
          failures[task] = code;
        }
        counters.repairedChunkLayers += attempted.filter(task => valid[task] && !failures[task]).length;
        break;
      }
      if (!repairBudget || blockedProvider) break;
      let failed = attempted.filter(task => failures[task] && !valid[task]);
      if (!failed.length) break;
      // Do not replay a transport error, rate limit, refusal or timeout. Entirely
      // malformed payloads are worth one more try only for a small task pack.
      const small = modelTasks.length + localFirstLayers.length <= 3;
      const malformed = failed.every(task => ["invalidJson", "emptyCompletion"].includes(failures[task]));
      if (reply ? !small && failed.length === attempted.length && !localFirstLayers.length : !small || !malformed) break;
      // Without useful lexical output, a second model request is unnecessary
      // for an independently usable pair. Only this one whole-document group,
      // only when NO half of the remote pair succeeded, and never suppress a
      // sibling's authorized repair or infer lexical data from a broken block.
      if(eligibleLexicalPair && groups.length===1 && chunk.starts.length===1 &&
         chunk.starts[0]===0 && chunk.text===request.text && reply &&
         failed.length===2 && failed.includes("segmentation") && failed.includes("pos") &&
         !valid.segmentation && !valid.pos && await checkedLexicalPair()) {
        counters.skippedLexicalRepair=true;
        break;
      }
      // Keep these rows available to the current receipt even if a different
      // genuinely missing layer needs the single authorized repair attempt.
      // Deferred layers retain their original failure code and coverage gap.
      const deferred = failed.filter(task=>{
        try{return enoughSpeechDraft(task,chunk,partialSpeechRows[task],failures[task]);}
        catch{return false;}
      });
      if(deferred.length) {
        const counts=counters.deferredSpeechRepair??={};
        for(const task of deferred)counts[task]=(counts[task]??0)+chunk.starts.length;
        failed=failed.filter(task=>!deferred.includes(task));
        if(!failed.length) break;
      }
      repairBudget--;
      repairNerReferences = mode==="hybrid" && request.mode==="hybrid" && failed.includes("ner") &&
        failures.ner==="conflictingEntityReference";
      counters.repairCalls++;
      for (const task of failed) {
        if (mode === "hybrid" && ["conflictingQuoteRoles","conflictingSemanticFields"].includes(failures[task]))
          initialConflicts.set(task,failures[task]);
        // An older failed reply cannot speak for the replacement attempt.
        if(includeModelReview){delete partialSpeechRows[task];delete gapEvidence[task];}
        delete failures[task]; delete assertionChecks[task];
      }
      attempted = failed;
      repair = true;
    }
    if (valid.ner && pinnedWords.size) stored.nerPinned = 1;
    if (useCache && !cacheReadFailure && isolatedPosEntry && retainedPosPath) {
      let releasePos;
      try { releasePos=await cacheLocker(retainedPosPath,(config.timeoutSeconds+30)*1000); }
      catch(error){if(mode!=="hybrid"||!cacheFailure(error))throw error;
        counters.cacheWriteFailures=(counters.cacheWriteFailures??0)+1;}
      if(releasePos){
        try { await atomicJson(retainedPosPath, isolatedPosEntry); }
        catch { counters.cacheWriteFailures = (counters.cacheWriteFailures || 0) + 1; }
        finally { try{await releasePos();}catch(error){if(mode!=="hybrid"||!cacheFailure(error))throw error;
          counters.cacheWriteFailures=(counters.cacheWriteFailures??0)+1;} }
      }
    }
    if (useCache && !cacheReadFailure && (promote || receivedPayload)) {
      if (mode === "model" && !hasModelPosEvidence(stored)) {
        delete stored.posEvidenceVersion;
        delete stored.posEvidenceRows;
      }
      try { await atomicJson(cachePath, stored); }
      catch { counters.cacheWriteFailures = (counters.cacheWriteFailures || 0) + 1; }
    }
    const reused = remoteTasks.filter(task => valid[task] && !failures[task]);
    if (chunk.starts.length > 1 && reused.length) {
      for (let i = 1; i < chunk.starts.length; i++)
        try {await recordCacheHit(config, reused, request.requestId, chunk.text);}
        catch(error){if(mode!=="hybrid"||!cacheFailure(error))throw error;
          counters.cacheWriteFailures=(counters.cacheWriteFailures??0)+1;}
      counters.localCacheHits += chunk.starts.length - 1;
      counters.reusedLayers += (chunk.starts.length - 1) * reused.length;
    }
    counters.chunks += chunk.starts.length;
    onProgress({
      event: "progress",
      taskType: "joint",
      status: "running",
      phase: "chunks",
      networkCalls: counters.networkCalls,
      localCacheHits: counters.localCacheHits,
      layer: null,
      completedChunks: counters.chunks,
      totalChunks,
    });
    return { valid, failures, receivedPayload, starts: chunk.starts, length: Array.from(chunk.text).length, review, assertionChecks, modelCitations, partialSpeechRows, partialNonSpeechRows, ...(includeModelReview && {gapEvidence}), ...((trackNerEvidence || trackNerReference) && {nerAttemptHistory}) };
  }
  const conflicts = new Set();
  const scanFailures = new Set(), missingEntityRanges = [];
  const disputedRanges = { events: [], relations: [] };
  const localParts = [], entityIssues = {}, assertionIssues = {}, entityFailureCodes = new Set();
  const readonlyAssertions = {}, readonlyRoleOptions = {}, encodedOptions = [], repeatedOptions = [];
  let rejectedEntities = 0, anchoredLabelRejects = 0, entityReview;
  const rejectedLabelSpans = new Set();
  for (const result of completed) {
    for (const task of remoteTasks) {
      if (result.failures[task] || !result.valid[task]) {
        const code = result.failures[task] || "missingLayer";
        const explicitHybridConflict = mode === "hybrid" &&
          ["conflictingQuoteRoles","conflictingSemanticFields"].includes(code);
        // A missing earlier block must not obscure a later explicit conflict.
        if (explicitHybridConflict || !failures[task]) failures[task] = code;
        if (code === "orderedSourceMismatch" || code === "conflictingSentenceAction" ||
            (code === "ambiguousRole" && !judgment) || explicitHybridConflict) conflicts.add(task);
        if (assertionTasks.has(task) && /^(?:negated|conditional|documentOnly)(?:Event|Relation)$/u.test(code))
          for (const start of result.starts) disputedRanges[task].push({start, end: start + result.length});
        if (task === "ner") {
          entityFailureCodes.add(code);
          for (const start of result.starts) missingEntityRanges.push({start,end:start+result.length});
        }
        if (task === "errors") scanFailures.add(code);
        const notes=result.assertionChecks?.[task];
        if(notes){
          const copies=result.starts.length;
          const totals=(counters.assertionDiagnostics??={})[task]??={verified:0,rejected:0,uninspected:0};
          for(const key of ["verified","rejected","uninspected"]) totals[key]+=notes[key]*copies;
          if (mode==="model" && request.mode==="model" && notes.rejected && notes.review.length) {
            const rows=readonlyAssertions[task]??=[];
            for(const start of result.starts) for(const row of notes.review) {
              if(rows.length>=assertionReviewLimit) break;
              rows.push(offsetAssertionReviewRow(row,start));
            }
          }
          if(smarkEnv("ROLE_POSITION_REVIEW")!=="0" && notes.roleOptions?.length &&
              ["model","hybrid"].includes(request.mode)) {
            const rows=readonlyRoleOptions[task]??=[];
            for(const start of result.starts)for(const row of notes.roleOptions){
              if(rows.length>=roleReviewLimit)break;
              rows.push(shiftRoleOccurrenceDraft(row,start));
            }
          }
          if(includeModelReview && task==="events"){
            for(const [source,target] of [[notes.encodedOptions,encodedOptions],[notes.repeatedOptions,repeatedOptions]]){
              if(!source?.length)continue;
              for(const start of result.starts){
                if(target.length>=roleReviewLimit)break;
                for(const row of source){
                  if(target.length>=roleReviewLimit)break;
                  target.push(shiftRoleOccurrenceDraft(row,start));
                }
              }
            }
          }
          const reasonCounts=assertionIssues[task]??={};
          for(const [code,count] of Object.entries(notes.issues))
            reasonCounts[code]=(Object.hasOwn(reasonCounts,code)?reasonCounts[code]:0)+count*copies;
        }
        if (task === "ner" && result.review) {
          rejectedEntities += result.review.rejected * result.starts.length;
          const anchors = result.review.labelRejectsWithLocalAnchor;
          anchoredLabelRejects += anchors.length * result.starts.length;
          for (const base of result.starts)
            for (const [start,end] of anchors) rejectedLabelSpans.add(`${base+start}:${base+end}`);
          for (const [code, count] of Object.entries(result.review.issues))
            entityIssues[code] = (entityIssues[code] ?? 0) + count * result.starts.length;
          for (const start of result.starts) {
            parts.ner.push({ start, items: result.review.items });
            if (result.review.local.length) localParts.push({ start, items: result.review.local });
          }
        }
      } else {
        for (const start of result.starts) parts[task].push({ start, items: result.valid[task] });
      }
    }
  }
  for (const entries of Object.values(parts)) entries.sort((a, b) => a.start - b.start);
  onProgress({
    event: "progress",
    taskType: "joint",
    status: "running",
    layer: null,
    phase: "validating",
    completedChunks: counters.chunks,
    totalChunks,
  });
  const sameTokenSpans = (items, tokens) => Array.isArray(items) && Array.isArray(tokens) &&
    items.length === tokens.length && items.every((item, i) =>
      item.itemText === tokens[i].itemText && isDeepStrictEqual(item.spans, tokens[i].spans));
  const localResult = (task, tokens, evidence = localNlp, allowCleanScan = false) => {
    if (mode !== "hybrid" || task === "paragraphs") return null;
    try {
      if (hasLocalSixLayer(task)) {
        const local = localSixItems(task, request.text, evidence, judgment);
        // A negated/conditional chunk cannot supply a fallback action. A
        // separate, verified statement elsewhere in the document still can.
        const blocked = disputedRanges[task];
        const safe = !blocked?.length ? local : local.filter(item =>
          item.spans.every(s => !blocked.some(r => s.start < r.end && r.start < s.end)));
        return safe.length || (task === "errors" && allowCleanScan) ? safe : null;
      }
      if (!evidence || !localTasks.has(task)) return null;
      const items = task === "ner" ? localEntityItems(evidence) : localItems(task, request.text, evidence, tokens);
      // An empty fallback is not evidence that a failed model layer was correct.
      return items.length ? items : null;
    } catch { return null; }
  };
  // Apply the same final source-only NER corrections wherever an entire
  // accepted layer came from local evidence. Never rewrite valid model rows,
  // mixed recovery, previous receipts, or review-only candidates this way.
  function finalizeLocalNer(items) {
    return excludeLocalTitleTimes(request.text,mergeLocalDateClocks(request.text,items,localNlp));
  }
  const concreteLocalNer = items => {
    if (!items?.length) return null;
    const ready = finalizeLocalNer(items);
    return ready.length ? ready : null;
  };
  // Empty/omitted NER is weaker evidence than a provider outage. Require
  // matching Java offsets and the pure-local converter, not prompt hints alone.
  const anchoredLocalEntities = () => {
    if (mode !== "hybrid" || !javaEntityRows || previousResponse?.entityReview ||
        rejectedEntities || parts.ner?.some(part => part.items.length)) return null;
    const anchors = new Set(javaEntityRows.filter(Array.isArray).map(row => JSON.stringify(row)));
    // A readable empty/missing layer needs exact Java coordinates in the
    // final output, not just an anchor that a later correction moves/removes.
    const items = concreteLocalNer(localResult("ner"))?.filter(item => item.spans.every(({start,end}) =>
      anchors.has(JSON.stringify([start,end,item.label]))));
    return items?.length ? items : null;
  };
  // A stopped-but-undecodable or truncated completion is not a semantic
  // disagreement. Use an independently grounded local layer ONLY if every
  // chunk lacked a readable reply, including earlier attempted repairs. Never
  // replace partial/cached evidence, refusals, or a saved review.
  function recoverUnreadableNer() {
    if (mode !== "hybrid" || previousResponse?.entityReview || rejectedEntities ||
        !javaEntityRows ||
        !completed.some(block => unreadableReplies.has(block.failures.ner)) ||
        !completed.every(block => !block.receivedPayload && !block.valid.ner &&
          (unreadableReplies.has(block.failures.ner) || unavailableReplies.has(block.failures.ner)))) return null;
    try {
      const local = concreteLocalNer(localEntityItems(localNlp, true));
      const anchors = new Set(javaEntityRows.map(row => JSON.stringify(row)));
      return local?.some(item => item.spans.some(({start,end}) =>
        anchors.has(JSON.stringify([start,end,item.label])))) ? local : null;
    } catch { return null; }
  }
  // The final review may have replaced an earlier review. Require
  // a complete negative proof across EVERY initial and repair call, and
  // use the pre-remote local receipt, not a fresh computation after repair.
  function recoverAllAbsentNer(error,conflict) {
    if(!trackNerEvidence || !preRemoteLocalNer || preRemoteLocalNer.result.items.length>128 || conflict ||
       error.code!=="sourceMismatch" || counters.repairCalls>1 ||
       entityFailureCodes.size!==1 || !entityFailureCodes.has("sourceMismatch") ||
       parts.ner?.some(p=>p.items.length) || !completed.length ||
       !completed.every(block=>block.receivedPayload===true &&
         block.failures.ner==="sourceMismatch" && !block.valid.ner?.length &&
         block.review?.items?.length===0 && Array.isArray(block.nerAttemptHistory) &&
         block.nerAttemptHistory.length>=1 && block.nerAttemptHistory.length<=2 &&
         block.nerAttemptHistory[0].phase==="initial" &&
         (block.nerAttemptHistory.length===1 || block.nerAttemptHistory[1].phase==="repair") &&
         block.nerAttemptHistory.every(a=>a.allAbsent===true && Number.isSafeInteger(a.rejected) && a.rejected>0 && a.finishedAt))) return null;
    const phases={initial:{count:0,rejected:0,start:null,end:null},repair:{count:0,rejected:0,start:null,end:null}};
    for(const block of completed)for(const a of block.nerAttemptHistory){
      const p=phases[a.phase];p.count++;
      p.rejected+=a.rejected*block.starts.length;
      if(!p.start || a.startedAt<p.start)p.start=a.startedAt;
      if(!p.end || a.finishedAt>p.end)p.end=a.finishedAt;
    }
    const {initial,repair}=phases,total=initial.rejected+repair.rejected;
    const localAttempt=preRemoteLocalNer.attempts?.at(-1);
    if(!initial.count || repair.count!==counters.repairCalls || !Number.isSafeInteger(total) || total>128 ||
       (!repair.count && (initial.rejected!==rejectedEntities || entityIssues.sourceMismatch!==total)) ||
       localAttempt?.provider!=="local" || localAttempt.status!=="success" ||
       !(Date.parse(localAttempt.finishedAt)<=Date.parse(initial.start)) ||
       (repair.count && !(Date.parse(initial.start)<=Date.parse(repair.start))))return null;
    return {layer:preRemoteLocalNer,phases,total};
  }
  // A reference conflict is not a valid model result. If the single
  // opted-in repair still cannot establish the original positions, publish
  // the independently validated WHOLE local layer instead (never merge a
  // partial remote candidate). Every failing chunk needs an exact local
  // anchor in its own range. Keep both remote failure phases in the receipt.
  function recoverReferenceConflictNer(error) {
    if(!trackNerReference || !preRemoteLocalNer ||
       error.code!=="conflictingEntityReference" || counters.repairCalls!==1 ||
       entityFailureCodes.size!==1 || !entityFailureCodes.has("conflictingEntityReference"))
      return null;
    const failed=completed.filter(b=>b.failures.ner || !b.valid.ner);
    const localAttempt=preRemoteLocalNer.attempts?.at(-1);
    if(!failed.length || localAttempt?.provider!=="local" || localAttempt.status!=="success")
      return null;
    const anchors=new Set(javaEntityRows.map(row=>JSON.stringify(row)));
    const local=preRemoteLocalNer.result.items
      .filter(({spans:[s],label})=>anchors.has(JSON.stringify([s.start,s.end,label])));
    const phases=[];
    const repairReasons=new Set(["conflictingEntityReference","invalidEntityReference","ambiguousEntityReference","invalidOccurrence","invalidSentenceIndex","sourceMismatch","emptyLayer"]);
    for(const block of failed){
      const h=block.nerAttemptHistory;
      if(block.failures.ner!=="conflictingEntityReference" || !Array.isArray(h) ||
         h.length<1 || h.length>2 || h[0].phase!=="initial" ||
         h[0].outcome!=="conflictingEntityReference" ||
         !Number.isSafeInteger(h[0].referenceConflicts) || h[0].referenceConflicts<1 ||
         !block.starts.every(start=>local.some(({spans:[s]})=>s.start>=start && s.end<=start+block.length)))
        return null;
      const first=h[0], repair=h[1];
      if(repair && (repair.phase!=="repair" || !repair.targetedReferenceRepair ||
         repair.outcome!=="conflictingEntityReference" || !repairReasons.has(repair.reason)))
        return null;
      for(const a of h){
        if(!(Date.parse(localAttempt.finishedAt)<=Date.parse(a.startedAt)) ||
           !(Date.parse(a.startedAt)<=Date.parse(a.finishedAt)))return null;
        phases.push({...a,copies:block.starts.length});
      }
      if(repair && !(Date.parse(first.finishedAt)<=Date.parse(repair.startedAt)))return null;
    }
    if(phases.filter(a=>a.phase==="repair").length!==1)return null;
    const first=phases.filter(a=>a.phase==="initial"), last=phases.find(a=>a.phase==="repair");
    const totalConflicts=first.reduce((sum,a)=>sum+a.referenceConflicts*a.copies,0);
    // All supplied remote rows are excluded from this result. A good remote
    // chunk can stay in the remote-only cache, but cannot alter this receipt.
    if(!Number.isSafeInteger(totalConflicts) || totalConflicts>512)return null;
    const discarded=completed.reduce((n,b)=>n+(b.valid.ner?.length||0)*b.starts.length,0)+
      phases.reduce((n,a)=>n+a.acceptedRows*a.copies,0);
    return {layer:preRemoteLocalNer,first,last,totalConflicts,discarded};
  }
  // A failed block can offer independently located local evidence for
  // manual review. A verified span does not prove the failed block is complete.
  function failedBlockEntityReview() {
    if (mode !== "hybrid" || align || judgment || layers.ner.status !== "failed" ||
        entityFailureCodes.has("providerRefusal") || !javaEntityRows || !completed.some(block => !block.failures.ner && block.valid.ner?.length === 0))
      return undefined;
    const ranges=completed.filter(block => !block.receivedPayload && !block.valid.ner &&
      unreadableReplies.has(block.failures.ner))
      .flatMap(block=>block.starts.map(start=>({start,end:start+block.length})));
    if (!ranges.length) return undefined;
    try {
      const anchors = new Set(javaEntityRows.map(row => JSON.stringify(row)));
      const accepted = localEntityItems(localNlp, true).filter(({label,spans}) => spans.length === 1 &&
        spans.every(({start,end})=>anchors.has(JSON.stringify([start,end,label])) &&
          ranges.some(range=>range.start<=start && end<=range.end)));
      if (!accepted.length) return undefined;
      const rows = toRaw("ner", accepted, request.text).map((row,index)=>({
        ...row, start:accepted[index].spans[0].start, end:accepted[index].spans[0].end,
      })).sort((a,b)=>a.start-b.start || a.end-b.end || (a.label<b.label ? -1 : Number(a.label>b.label))).slice(0,24);
      return {source:"local-unreadable-block",rows};
    } catch { return undefined; }
  }
  // Recover only missing blocks. Do not replace valid model rows or
  // conceal a rejected span, ambiguous ID or unsupported label.
  function recoverMissingBlocks() {
    if (!align || rejectedEntities || !parts.ner?.some(p=>p.items.length) ||
        !missingEntityRanges.length || !javaEntityRows) return null;
    const anchors=new Set(javaEntityRows.map(r=>JSON.stringify(r)));
    const additions=[];
    for (const {start,end} of missingEntityRanges) {
      const rows=recordProof().filter(({spans:[s]})=>start<=s.start && s.end<=end);
      if (!rows.some(({spans:[s],label})=>anchors.has(JSON.stringify([s.start,s.end,label])))) return null;
      additions.push(...rows);
    }
    const full=mergeItems("ner",parts.ner,request.text).concat(additions);
    const checked=reconcileEntities(request.text,full,[],[]);
    return judgment ? judgment("ner",checked) : checked;
  }
  const keywordEvidence = async () => {
    if (mode !== "hybrid" || !prepareKeywordFallback) return localNlp;
    try { return await prepareKeywordFallback() ?? localNlp; }
    catch { return localNlp; }
  };
  let localPair = null, alignedPair = null;
  if (mode === "hybrid" && pending.includes("segmentation") && pending.includes("pos")) {
    let compatible = false;
    try {
      if (!failures.segmentation && !failures.pos) {
        const modelTokens = mergeItems("segmentation",parts.segmentation,request.text);
        const modelPos = mergeItems("pos",parts.pos,request.text);
        compatible = modelTokens.length > 0 && sameTokenSpans(modelPos, modelTokens);
        if (compatible && align) {
          const tokens = localResult("segmentation");
          const pos = tokens && localResult("pos",tokens);
          if (pos) {
            // Prefer stable word boundaries. Take an unknown word's tag
            // from the model only for the same exact span, never by index.
            const byStart = new Map(modelPos.map(row=>[row.spans[0].start,row]));
            alignedPair = {segmentation:tokens, pos:pos.map(row=>{
              const peer = byStart.get(row.spans[0].start);
              return row.label==="X" && peer?.itemText===row.itemText ? {...row,label:peer.label} : row;
            })};
          }
        }
      }
    } catch { /* The invalid pair can be recovered below. */ }
    if (!compatible) {
      // Two new layers may switch together, but a saved segmentation is immutable.
      const tokens = lexicalReceipt?.layers.segmentation.result.items ?? localResult("segmentation");
      const pos = lexicalReceipt?.layers.pos.result.items ?? (tokens && localResult("pos",tokens));
      if (pos) localPair = {segmentation:tokens,pos};
    }
  }
  for (const task of pending) {
    let items, fromLocal = false, recoveryReason, preRemoteLocalAttempt;
    function commit(layerItems) {
      if (align && task === "ner") {
        const local = mode === "hybrid" && !fromLocal ? localResult("ner") : null;
        layerItems = recordEntities(request.text,layerItems,local ?? []);
      }
      if (task === "ner" && (mode === "local" || mode === "hybrid" && (align || fromLocal))) {
        layerItems = enrichEntities(request.text, layerItems);
        if (mode === "hybrid" && fromLocal) layerItems = excludeLocalTitleTimes(request.text, layerItems);
      }
      // Apply after all local NLP, date, taxonomy and record reconciliation
      // so a title candidate cannot be restored by another evidence path.
      if (mode === "local" && task === "ner") {
        layerItems = finalizeLocalNer(layerItems);
        if (localNlp?.uie?.state === "partial" && !javaEntityRows) {
          // A partial scan cannot certify an empty document, including when the
          // last actually observed entity is removed by final title/date checks.
          const observed = new Set(localNlp.uie.rows.map(row=>JSON.stringify(row)));
          requireValue(layerItems.some(item=>item.spans.some(({start,end})=>
            observed.has(JSON.stringify([start,end,item.label])))), "localNlpUnavailable");
        }
      }
      if (align && task === "keywords") {
        const local = mode === "local" || fromLocal ? layerItems : localResult("keywords");
        if (local?.length) layerItems = recordKeywords(request.text,local,
          mode === "hybrid" && !fromLocal ? layerItems : []);
      }
      if (task === "pos") {
        const tokens = layers.segmentation.result?.items;
        requireValue(sameTokenSpans(layerItems,tokens),"posDependencyMismatch");
        layerItems=layerItems.map((item,i)=>({...item,tokenItemId:tokens[i].itemId}));
      }
      const layer=layers[task];
      layer.status="success";
      layer.error=null;
      layer.result={
        resultId:randomUUID(), revisionId:request.revisionId, specVersion:"1.1.0",
        producerKind:"automatic",
        dependencyResultId:task==="pos"?layers.segmentation.result.resultId:null,
        items:layerItems,
      };
    }
    try {
      if (alignedPair?.[task]) {
        commit(alignedPair[task]);
        (counters.alignedLayers ??= []).push(task);
      } else if (localPair?.[task]) {
        fromLocal=true;commit(localPair[task]);
      } else {
        requireValue(!failures[task], failures[task] || "invalidAnnotation");
        if (task === "paragraphs")
          items = convertItems(
            task,
            paragraphs(
              request.text,
              align ? [] : mergeItems("semantic", parts.semantic || [], request.text),
            ),
            request.text,
          );
        else if (mode === "local" && hasLocalSixLayer(task))
          items = localSixItems(task, request.text, {...localNlp, localOnly:true, allowStructuralGaps:true}, judgment, true);
        else if (mode === "local") items = localItems(task, request.text, localNlp, layers.segmentation.result?.items);
        else items = mergeItems(task, parts[task], request.text);
        if (counters.discardedClauseCandidates?.[task]) requireValue(items.length, "invalidEvidenceReference");
        if (mode === "hybrid" && task === "errors" && items.length)
          items = alignCorrections(localResult(task),items);
        if (align && mode === "hybrid" && items.length) {
          if (task === "semantic") {
            const local = localResult(task);
            if (local) {
              items = recordSemantics(request.text,local,items);
              (counters.alignedLayers ??= []).push(task);
            }
          } else if (task === "segmentation" && !pending.includes("pos")) {
            const local = localResult(task);
            if (local) {
              items = local;
              (counters.alignedLayers ??= []).push(task);
            }
          }
        }
        // Keep the provider cache independent of local decisions. Recovery
        // happens once on the whole revision, never on a fragment with offsets
        // relative to a different chunk.
        if (mode === "hybrid" && !items.length && parts[task]?.length &&
            (task === "keywords" || hasLocalSixLayer(task))) {
          const evidence = task === "keywords" ? await keywordEvidence() : localNlp;
          const alternative = localResult(task, layers.segmentation.result?.items, evidence);
          if (alternative) { items = alternative; fromLocal = true; recoveryReason = "emptyLayer"; }
        }
        // Post-validation decisions must be identical on cached responses.
        if (mode === "hybrid" && !fromLocal && (task === "intent" || task === "sentiment")) {
          let continuing = false;
          items = items.map(item => {
            const speech = speechEvidence(item.itemText);
            // A request may express a genuine feeling. Only objective
            // measurements warrant overriding a valid sentiment label.
            if (task === "sentiment" && speech?.prospective) return item;
            let label = speech?.[task];
            if (caseRecord && task === "sentiment" && !label && item.label === "NEGATIVE" &&
                objectiveCaseNarrative(item.itemText)) label = "NEUTRAL";
            continuing = caseRecord && task === "intent" && requestedRelief(item.itemText, continuing);
            if (continuing && !label && item.label === "INFORM") label = "REQUEST";
            if (!label || label === item.label) return item;
            const changes = counters.speechCorrections ??= {};
            changes[task] = (changes[task] ?? 0) + 1;
            return { ...item, label };
          });
        }
        if (mode === "hybrid" && !judgment && !fromLocal && assertionTasks.has(task)) {
          items = items.filter(item => {
            const speech = speechEvidence(item.itemText);
            if (!speech?.prospective || speech.prospective !== item.label) return true;
            counters.discardedProspectiveAssertions = (counters.discardedProspectiveAssertions ?? 0) + 1;
            return false;
          });
        }
        if (task === "ner" && mode === "local")
          items = reconcileEntities(request.text,items,[],[]);
        if (task === "ner" && mode === "hybrid") {
          const evidence = name => failures[name] ? [] :
            layers[name].result?.items ?? mergeItems(name, parts[name] || [], request.text);
          items = reconcileEntities(request.text, items, evidence("relations"), evidence("events"));
          if (!items.length && parts.ner?.length) {
            const alternative = anchoredLocalEntities();
            if (alternative) { items = alternative; fromLocal = true; recoveryReason = "emptyLayer"; }
          }
        }
        // Only successful new layers, after chunk offsets are known. Retained
        // snapshots, manual edits and failures are never filled in or relabelled.
        if (task === "ner" || (!fromLocal && mode !== "local" && assertionTasks.has(task))) {
          if (judgment) items = judgment(task, items);
        }
        commit(items);
      }
    } catch (error) {
      // A grounding disagreement or accepted model row is review material.
      // A total output-label rejection is a distinct, narrow fallback case.
      const isUnavailable = code => unavailableReplies.has(code);
      const unavailable = isUnavailable(error.code) && [...entityFailureCodes].every(isUnavailable);
      const allLabelsRejected = error.code === "invalidLabel" &&
        entityFailureCodes.size === 1 && entityFailureCodes.has("invalidLabel") &&
        rejectedEntities > 0 && entityIssues.invalidLabel === rejectedEntities &&
        anchoredLabelRejects === rejectedEntities;
      const evidence = task === "keywords" ? await keywordEvidence() : localNlp;
      const missingNer = task === "ner" && error.code === "missingLayer" &&
        entityFailureCodes.size === 1 && entityFailureCodes.has("missingLayer");
      // An explicit conflicting verdict, negation or condition must stay
      // visible for review. Never relabel it as a positive transaction.
      // A later transport/format failure cannot erase an earlier
      // source-grounded or ambiguous parsed NER reply. This applies only
      // in the initial repair route and only while NER is failed;
      // a fully valid corrected model output still follows normal success.
      const historicalNerBarrier=task==="ner" && trackNerEvidence &&
        completed.some(b=>b.nerAttemptHistory?.some(a=>a.phase==="repair")) &&
        completed.some(b=>b.nerAttemptHistory?.some(a=>a.barrier));
      const conflict = conflicts.has(task) || error.code === "unsupportedJudgmentAssertion" || historicalNerBarrier;
      const restored = task === "ner" && !conflict && (missingNer || unavailable) && recoverMissingBlocks();
      const unreadable = task === "ner" && !conflict && !restored && recoverUnreadableNer();
      let alternative = conflict ? null : restored || unreadable || (missingNer ? anchoredLocalEntities() :
        task === "ner" && (!(unavailable || allLabelsRejected) || parts.ner?.some(part => part.items.length > 0))
        ? null : localResult(task,layers.segmentation.result?.items,evidence,
          task === "errors" && hanlpStageUsable(localNlp,"rows") &&
          scanFailures.size > 0 && [...scanFailures].every(code => isUnavailable(code) || code === "missingLayer") &&
          !parts.errors?.some(p => p.items.length)));
      if (alternative && task === "ner" && !restored && !unreadable && !missingNer && !previousResponse?.entityReview &&
          !parts.ner?.some(part => part.items.length))
        alternative = concreteLocalNer(alternative);
      const coversRejected = !allLabelsRejected || (() => {
        if (task !== "ner" || !alternative) return true;
        const emitted = new Set(alternative.flatMap(row=>row.spans.map(({start,end})=>`${start}:${end}`)));
        return [...rejectedLabelSpans].every(key=>emitted.has(key));
      })();
      const referenceRecovery = task==="ner" && !alternative ? recoverReferenceConflictNer(error) : null;
      const retainedNer = task === "ner" && !alternative ? recoverAllAbsentNer(error, conflict) : null;
      if(referenceRecovery){
        const {layer,first,last,totalConflicts,discarded}=referenceRecovery;
        fromLocal=true;
        recoveryReason="conflictingReferencesAfterRepair";
        layers.ner.status="success";
        layers.ner.result=layer.result;
        layers.ner.error=null;
        preRemoteLocalAttempt=layer.attempts.at(-1);
        const firstStart=first.map(a=>a.startedAt).sort()[0],firstEnd=first.map(a=>a.finishedAt).sort().at(-1);
        for(const [phase,a] of [["initial",{startedAt:firstStart,finishedAt:firstEnd,
            reason:"conflictingEntityReference",rejected:totalConflicts}],["repair",{...last,rejected:last.referenceConflicts*last.copies}]]){
          layers.ner.attempts.push({attemptId:randomUUID(),provider:config.id,model:config.model,
            adapterVersion,promptVersion,resolvedModel:null,providerRequestId:null,phase,
            startedAt:a.startedAt,finishedAt:a.finishedAt,status:"failed",
            error:{code:a.reason,...(a.rejected?{issues:{conflictingEntityReference:a.rejected}}:{}),
              message:"远端实体未通过编号或位置校验，已回退到事先独立校验的本地候选，仍需复核。",retryable:true}});
        }
        counters.remoteNerReferenceRecovery={
          source:"validatedBeforeRemote",scope:"entireLocalLayer",localResultId:layer.result.resultId,
          initialFailures:first.length,initialConflicts:totalConflicts,repairReason:last.reason,
          excludedRemoteCandidates:discarded,acceptedRemoteRows:0,needsReview:true,
        };
      } else if (retainedNer) {
        // The successful attempt is listed last for existing consumers. Its
        // timestamps, IDs and result come from the real pre-inference receipt.
        const {layer, phases: {initial, repair}, total} = retainedNer;
        fromLocal = true;
        recoveryReason = repair.count ? "unanchoredProviderEntitiesAfterRepair" : "unanchoredProviderEntities";
        layers.ner.status = "success";
        layers.ner.error = null;
        layers.ner.result = layer.result;
        preRemoteLocalAttempt = layer.attempts.at(-1);
        for (const [phase, proof] of Object.entries(retainedNer.phases)) {
          if (!proof.count) continue;
          layers.ner.attempts.push({
            attemptId:randomUUID(), provider:config.id, model:config.model, adapterVersion, promptVersion,
            resolvedModel:!repair.count && resolvedModels.size === 1 ? [...resolvedModels][0] : null,
            providerRequestId:!repair.count && requestIds.size === 1 ? [...requestIds][0] : null,
            startedAt:proof.start, finishedAt:proof.end, status:"failed", phase,
            error:{code:"sourceMismatch", issues:{sourceMismatch:proof.rejected},
              message:"该阶段全部远端实体均无原文依据，已保留事先独立校验的本地结果。", retryable:true}
          });
        }
        counters.remoteNerRejected = {reason:"sourceMismatch", rejected:total,
          acceptedRemoteRows:0, localSource:"independentValidated", scope:"allLiteralRowsAbsent"};
        if (repair.count) {
          counters.remoteNerRepairJournal = {source:"validatedBeforeRemote",
            initialAttempts:initial.count, repairAttempts:repair.count,
            initialRejected:initial.rejected, repairRejected:repair.rejected, allWhollyAbsent:true};
        }
      } else if (alternative && coversRejected && (task!=="pos" || sameTokenSpans(alternative,layers.segmentation.result?.items))) {
        if (restored) counters.restoredEntityBlocks = missingEntityRanges.length;
        fromLocal=!restored;commit(alternative);
        recoveryReason = error.code || "invalidAnnotation";
      } else {
        layers[task].status = "failed";
        layers[task].result = null;
        if (task === "ner" && parts.ner?.length) {
          const items = mergeItems("ner", parts.ner, request.text);
          const rows = toRaw("ner", items, request.text);
          if (rows.length) entityReview = { rows, rejected: rejectedEntities };
          else if (localParts.length) {
            localParts.sort((a,b) => a.start - b.start);
            const local = toRaw("ner", mergeItems("ner", localParts, request.text), request.text);
            entityReview = { rows: local, rejected: rejectedEntities, source: "local" };
          }
        }
        layers[task].error = {
          code: error.code || "invalidAnnotation",
          ...(task === "ner" && rejectedEntities ? { issues: entityIssues } : {}),
          ...(Object.keys(assertionIssues[task]??{}).length ? {issues:assertionIssues[task]} : {}),
          message: error.code === "localNoEvidence" && mode === "local" && !judgment &&
            assertionTasks.has(task) && nonFactualContext(request.text)
            ? "原文包含虚构叙述，未将情节标为现实事实。需要标注情节时，请手动圈选。" :
            error.code === "localNoEvidence" ? "本地没有足够证据生成该层建议，可人工标注。" :
            "该层未通过原文或模型校验，请检查后显式重试。",
          retryable: error.code !== "localNoEvidence",
        };
      }
    }
    // Compare fresh, valid model output with independently grounded local
    // mentions. Differences are advisory receipt metadata, never layer items.
    if (task === "ner" && mode === "hybrid" && !fromLocal && !recoveryReason &&
        !rejectedEntities && !entityFailureCodes.size &&
        layers.ner.status === "success" && parts.ner?.some(part => part.items.length) &&
        javaEntityRows) {
      try {
        const model = layers.ner.result.items.flatMap(row => row.spans);
        const anchors = new Set(javaEntityRows.map(row => JSON.stringify(row)));
        const local = excludeLocalTitleTimes(request.text, localEntityItems(localNlp, true));
        const matches = new Map();
        for (const {spans, label} of local) {
          if (spans.length !== 1) continue;
          const {start, end} = spans[0];
          const key = JSON.stringify([start,end,label]);
          if (end - start > 80 || !anchors.has(key) || model.some(s => s.start < end && start < s.end)) continue;
          matches.set(key, {start,end,label});
        }
        const rows = [...matches.values()].sort((a,b) => a.start-b.start || a.end-b.end || a.label.localeCompare(b.label));
        if (model.length && rows.length) counters.localNerComparison = {count:rows.length,rows:rows.slice(0,10)};
      } catch { /* Diagnostics cannot affect a valid layer. */ }
    }
    if (fromLocal) {
      (counters.localFallbackLayers ??= []).push(task);
      if (recoveryReason) (counters.localFallbackReasons ??= {})[task] =
        /^[a-z][a-zA-Z0-9]{0,60}$/u.test(recoveryReason) ? recoveryReason : "invalidAnnotation";
    }
    const localParagraphs = task === "paragraphs";
    layers[task].attempts.push(preRemoteLocalAttempt ?? {
      attemptId: randomUUID(),
      provider: localParagraphs || fromLocal ? "local" : config?.id || "local",
      model: localParagraphs ? "localParagraphs" : (mode === "local" || fromLocal) && hasLocalSixLayer(task) ? "localRules" : fromLocal ? localNlp?.engine || "localNlp" : config?.model || (mode === "local" ? localNlp?.engine || "localNlp" : "localParagraphs"),
      resolvedModel: !localParagraphs && !fromLocal && resolvedModels.size === 1 ? [...resolvedModels][0] : null,
      adapterVersion,
      promptVersion,
      startedAt,
      finishedAt: new Date().toISOString(),
      status: layers[task].status,
      providerRequestId: !localParagraphs && !fromLocal && requestIds.size === 1 ? [...requestIds][0] : null,
      error: layers[task].error,
    });
    onProgress({
      event: "progress",
      taskType: task,
      status: layers[task].status,
      layer: layers[task],
      phase: "validating",
    });
  }
  const priorReview = previousResponse?.entityReview;
  if (mode === "hybrid" && previousResponse?.execution?.mode === mode && priorReview &&
      layers.ner.status === "failed" && !entityReview && !entityFailureCodes.has("providerRefusal")) {
    // validateResponse above re-grounded the old review against this exact
    // revision and task set. Preserve only draft data; it must never enter a
    // saved layer, override fresh evidence, or appear to come from this retry.
    entityReview = {
      rows: priorReview.rows.map(({itemText,label,occurrence})=>({itemText,label,occurrence})),
      rejected: priorReview.rejected,
      ...(priorReview.source === "local" && {source:"local"}),
      retainedFromPreviousAttempt: true,
    };
  }
  // Keep the supplier failure and its partial candidate. The second view is never a layer.
  // Evaluate the exact local route using only current in-memory evidence; never invoke transport.
  let independentLocalNer;
  if (mode === "hybrid" && request.mode === "hybrid" && request.text.length <= 4096 &&
      layers.ner.status === "failed" && layers.ner.error?.code === "sourceMismatch" &&
      entityFailureCodes.size === 1 && entityFailureCodes.has("sourceMismatch") &&
      entityReview?.rows.length && !entityReview.source && !entityReview.retainedFromPreviousAttempt &&
      rejectedEntities > 0 && javaEntityRows?.length && localNlp?.stages?.rows === "ready") {
    try {
      const req={...request, mode:"local", tasks:["ner"]};
      const receipt=await annotate(req,null,{mode:"local",localNlp,useCache:false});
      validateResponse(req,receipt);
      const items=receipt.layers.ner.result?.items;
      if (items?.length && items.length<=128 && receipt.layers.ner.status==="success" &&
          !receipt.execution.networkCalls && items.every(item=>item.spans.length===1)) {
        const rows=toRaw("ner",items,req.text).map((row,i)=>({...row,start:items[i].spans[0].start,end:items[i].spans[0].end}));
        independentLocalNer={source:"local-independent",revisionId:req.revisionId,textHash:hash(req.text),rows};
      }
    } catch { /* Draft unavailable; the failed remote receipt always survives. */ }
  }
  const blockReview = failedBlockEntityReview();
  // A rejected row can fail a whole layer even when other chunks were
  // independently validated. Offer those exact citations for inspection
  // without publishing a result, consuming repair budget or changing cache.
  if (includeModelReview && totalChunks > 1) {
    for (const task of assertionTasks) {
      const counts = counters.assertionDiagnostics?.[task];
      if (!counts?.rejected || layers[task].status !== "failed") continue;
      const rows = readonlyAssertions[task] ??= [];
      const source = Array.from(request.text);
      for (const block of completed) {
        const citations = block.modelCitations?.[task];
        if (!citations || block.failures[task] || !block.valid[task]?.length) continue;
        if (rows.length >= assertionReviewLimit) break;
        const text = source.slice(block.starts[0], block.starts[0]+block.length).join("");
        const chars = Array.from(text);
        const accepted = new Map();
        for (const item of block.valid[task]) {
          const key = JSON.stringify([item.itemText, item.label, item.spans[0]?.start]);
          // Multiple interpretations at the same position are not independent proof.
          accepted.set(key, accepted.has(key) ? null : item);
        }
        for (const raw of citations) {
          if (rows.length >= assertionReviewLimit) break;
          try {
            const hits = positions(text, raw.itemText);
            const nth = raw.occurrence === undefined && hits.length === 1 ? 0 : indexValue(raw.occurrence);
            const item = accepted.get(JSON.stringify([raw.itemText, assertionLabel(raw.label), hits[nth]]));
            if (!item || !Number.isSafeInteger(nth)) continue;
            const row = assertionReviewFromCitation(task, raw, item, text);
            if (!exactAssertionReview(row, chars)) continue;
            for (const start of block.starts) {
              if (rows.length >= assertionReviewLimit) break;
              const shifted = offsetAssertionReviewRow(row, start);
              if (!exactAssertionReview(shifted, source) || rows.some(r => !compareAssertionReview(r, shifted))) continue;
              rows.push(shifted);
              counts.verified++;
            }
          } catch { /* Nonessential review must not change the failed layer. */ }
        }
      }
    }
  }
  const reviewChars = Object.keys(readonlyAssertions).length ? Array.from(request.text) : [];
  const reviewTasks = Object.fromEntries(Object.entries(readonlyAssertions).flatMap(([task,rows])=>{
    if(layers[task].status!=="failed") return [];
    const grounded=rows.filter(row=>exactAssertionReview(row,reviewChars)).sort(compareAssertionReview)
      .filter((row,index,all)=>!index || compareAssertionReview(all[index-1],row)!==0);
    return grounded.length?[[task,grounded]]:[];
  }));
  // Preserve every existing ambiguous-role option, including later blocks.
  if(encodedOptions.length || repeatedOptions.length){
    const events=readonlyRoleOptions.events??=[];
    events.push(...encodedOptions.slice(0,Math.max(0,roleReviewLimit-events.length)));
    // The lower-priority class cannot displace a single legacy option.
    if(layers.segmentation?.status==="success")
      events.push(...repeatedOptions.slice(0,Math.max(0,roleReviewLimit-events.length)));
  }
  const roleReviewTasks=Object.fromEntries(Object.entries(readonlyRoleOptions).flatMap(([task,rows])=>{
    if(layers[task].status!=="failed")return [];
    const encodedEvent=includeModelReview && task==="events";
    const grounded=rows.map(row=>materializeRoleOccurrenceRow(row,request.text,encodedEvent,layers.segmentation)).filter(Boolean)
      .sort(compareRoleOccurrenceReview).filter((row,i,all)=>!i||compareRoleOccurrenceReview(all[i-1],row)!==0);
    return grounded.length?[[task,grounded]]:[];
  }));
  const nonSpeechDraft = {};
  if (["local","hybrid"].includes(mode) && request.mode===mode) {
    for(const task of nonSpeechTasks) {
      if(layers[task].status!=="failed" || !effectiveTasks.includes(task))continue;
      const remote=[];
      if(mode==="hybrid" && !["segmentation","pos","paragraphs"].includes(task)){
        for(const block of completed)for(const start of block.starts){
          try{remote.push(...mergeItems(task,[{start,items:[...(block.valid?.[task]??[]),...(block.partialNonSpeechRows?.[task]??[])]}],request.text));}catch{}
        }
      }
      const tokens=layers.segmentation.result?.items??[];
      let local=[];
      try{
        if(hasLocalSixLayer(task)){
          const localJudgment=judgmentReconciler(request.text,"local");
          try{local=localSixItems(task,request.text,{...localNlp,localOnly:true},localJudgment,true);}
          catch{if(assertionTasks.has(task)&&!localJudgment)local=localPartialAssertions(task,request.text,localNlp);}
        }else if(task==="ner"){
          // The independent local-only taxonomy and source checks, without
          // model relation/event enrichment or supplier-derived labels.
          const localJudgment=judgmentReconciler(request.text,"local");
          local=reconcileEntities(request.text,localItems(task,request.text,localNlp),[],[]);
          if(localJudgment)local=localJudgment(task,local);
          if(align)local=recordEntities(request.text,local);
          local=finalizeLocalNer(enrichEntities(request.text,local));
        }else if(localTasks.has(task))local=localItems(task,request.text,localNlp,tokens);
      }catch{/* No local candidates. Manual entry must still be available. */}
      const options={local,remote,tokens,reason:layers[task].error?.code,judgment};
      try{nonSpeechDraft[task]=assembleNonSpeechDraft(task,request.text,options);}
      catch{nonSpeechDraft[task]=assembleNonSpeechDraft(task,request.text,{reason:options.reason});}
    }
  }
  // Draft-only receipt for failed speech layers, partitioned by exact original
  // sentence. No extra model calls or mutation of failed/successful layers.
  let sentenceReview;
  if(includeModelReview){
    try{
      sentenceReview=modelSentenceReview(request,layers,completed);
      if(sentenceReview){
        const notes=modelSentenceGaps(request.text,sentenceReview,completed);
        if(notes)counters.modelSentenceGaps=notes;
      }
    }
    catch{/* The verified layer results remain authoritative. */}
  }
  const partialSpeech = {}, editableDraftTasks={};
  if (["local","hybrid"].includes(mode) && request.mode===mode) {
    for(const task of ["intent","sentiment"]){
      if(layers[task].status!=="failed" || !effectiveTasks.includes(task))continue;
      const remote=[];
      if(mode==="hybrid"){
        for(const block of completed)for(const start of block.starts){
          for(const row of [...(block.valid?.[task]??[]),...(block.partialSpeechRows?.[task]??[])]){
            remote.push({...row,spans:row.spans.map(span=>({...span,start:span.start+start,end:span.end+start}))});
          }
        }
      }
      let local=[];
      try{local=localSpeechPartial(task,request.text,{...localNlp,localOnly:true},judgment)?.items??[];}catch{/* Unknown sentences remain unknown. */}
      const conflicts=new Set();
      try{const review=assemblePartialSpeech(task,request.text,remote,local,conflicts);
        if(review)partialSpeech[task]=review;
        editableDraftTasks[task]=speechEditableDraft(task,request.text,review,conflicts,mode);
      }catch{/* Review must never turn an otherwise valid job into a failure. */}
    }
  }
  Object.assign(editableDraftTasks,nonSpeechDraft);
  // A usable manual draft does not turn an incomplete automatic layer into
  // success. It is a separately validated candidate, including an empty
  // manual entry when no trustworthy label or role could be recovered.
  if(["local","hybrid"].includes(mode)&&request.mode===mode){
    for(const task of effectiveTasks){
      if(layers[task].status!=="failed")continue;
      editableDraftTasks[task]??=unresolvedDraft(task,request.text,layers.segmentation.result?.items);
    }
  }
  // A same-route retry was already checked against the exact source, and
  // no fresh layer payload has reached any block in this attempt. Retain an
  // older editable draft only for a pure transport/envelope failure; a
  // semantic refusal, conflicting answer or usable fresh row takes priority.
  // No historical candidate is copied into layers or the model cache.
  if(mode==="hybrid"&&request.mode===mode&&previousResponse?.execution?.mode===mode&&
      previousResponse.editableDraft&&completed.length&&completed.every(b=>!b.receivedPayload)){
    for(const task of effectiveTasks){
      const old=previousResponse.editableDraft.tasks[task],fresh=editableDraftTasks[task],
        layer=layers[task],priorAttempt=previousResponse.layers[task]?.attempts?.at(-1);
      if(!old?.items?.length||!fresh||fresh.items.length||layer.status!=="failed"||
          !draftTransportFailures.has(layer.error?.code)||
          priorAttempt?.provider!==config?.id||priorAttempt?.model!==config?.model||
          conflicts.has(task)||disputedRanges[task]?.length||
          !completed.every(b=>draftTransportFailures.has(b.failures[task])&&!b.valid?.[task]&&
            !b.partialSpeechRows?.[task]?.length&&!b.partialNonSpeechRows?.[task]?.length))continue;
      if(task==="pos"){
        const tokens=layers.segmentation.result?.items??editableDraftTasks.segmentation?.items??[];
        if(!sameTokenSpans(old.items,tokens)||!old.items.every((row,i)=>row.tokenItemId===tokens[i].itemId))continue;
      }
      editableDraftTasks[task]=structuredClone(old);
      if(previousResponse.partialSpeechReview?.tasks?.[task])
        partialSpeech[task]=structuredClone(previousResponse.partialSpeechReview.tasks[task]);
      (counters.retainedEditableDraftLayers??=[]).push(task);
    }
  }
  const successful = effectiveTasks.filter(
    (task) => layers[task].status === "success",
  ).length;
  return {
    contractVersion: "1.1.0",
    requestId: request.requestId,
    revisionId: request.revisionId,
    textHash: hash(request.text),
    textLength: Array.from(request.text).length,
    offsetUnit: "unicodeCodePoint",
    requestedTasks,
    effectiveTasks,
    status:
      successful === effectiveTasks.length
        ? "success"
        : successful
          ? "partialFailure"
          : "failed",
    layers,
    ...(Object.keys(editableDraftTasks).length && {editableDraft:{revisionId:request.revisionId,textHash:hash(request.text),tasks:editableDraftTasks}}),
    ...(sentenceReview && {modelSentenceReview:sentenceReview}),
    ...(Object.keys(partialSpeech).length && {partialSpeechReview:{revisionId:request.revisionId,textHash:hash(request.text),tasks:partialSpeech}}),
    ...(entityReview && { entityReview }),
    ...(independentLocalNer && {independentLocalNer}),
    ...(blockReview && { failedBlockEntityReview: blockReview }),
    ...(Object.keys(reviewTasks).length && { modelAssertionReview:{
      source:assertionReviewSource,revisionId:request.revisionId,tasks:reviewTasks,
    } }),
    ...(Object.keys(roleReviewTasks).length && {roleOccurrenceReview:{
      source:roleReviewSource,revisionId:request.revisionId,textHash:hash(request.text),tasks:roleReviewTasks,
    }}),
    execution: {
      ...counters,
      promptTokens: counters.usageKnown ? counters.promptTokens : null,
      completionTokens: counters.usageKnown ? counters.completionTokens : null,
      cachedTokens: counters.cacheUsageKnown ? counters.cachedTokens : null,
      providerRequestIds: [...requestIds],
      resolvedModels: [...resolvedModels],
      durationMs: Math.round(performance.now() - start),
      strategy: mode === "local" ? "localNlp" : "jointChunked",
      mode,
      adapterVersion,
    },
  };
}
export function manual(envelope) {
  const { text, revisionId } = envelope;
  requireValue(
    typeof text === "string" &&
      text.isWellFormed() &&
      text.trim() &&
      Array.from(text).length <= 10000 &&
      typeof revisionId === "string" &&
      revisionId.length > 0 &&
      envelope.layers &&
      Object.keys(envelope.layers).every((task) => taskTypes.includes(task)),
    "invalidManual",
  );
  const layers = {};
  let tokens = [],
    segmentationId = null;
  for (const task of taskTypes) {
    if (!Object.hasOwn(envelope.layers, task)) {
      layers[task] = {
        taskType: task,
        status: "notRequested",
        result: null,
        error: null,
      };
      continue;
    }
    requireValue(task !== "pos" || segmentationId, "dependencyFailed");
    const items = convertItems(task, envelope.layers[task], text, tokens),
      resultId = randomUUID();
    if (task === "segmentation") {
      tokens = items;
      segmentationId = resultId;
    }
    layers[task] = {
      taskType: task,
      status: "success",
      error: null,
      result: {
        resultId,
        revisionId,
        specVersion: "1.1.0",
        producerKind: "manual",
        dependencyResultId: task === "pos" ? segmentationId : null,
        items,
      },
    };
  }
  return { layers };
}
