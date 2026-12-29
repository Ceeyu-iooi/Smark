import { hanlpRows } from "./localEvidence.js";
import { moneyEvidence } from "./moneyEvidence.js";
import { maskedPeople, residences, organizationHints } from "./entityEvidence.js";
import { entityLabels, positions, requireValue } from "./contract.js";
import { validClockRanges } from "./uieHints.js";

export const usesMentions = task => ["ner", "relations", "events"].includes(task);

// Java returns only offsets. Derive every surface from this exact source;
// never pass an unchecked external string to the provider.
export function buildMentions(chunk, sentences, local) {
  return collectMentions(chunk, sentences, local, false);
}

// Prompt budgets bound remote input, not the number of accepted local spans.
// The caller provides exactly one complete source sentence at its global offset.
export function localSentenceMentions(text, start, local) {
  return collectMentions({text, starts:[start]}, [], local, true);
}

function collectMentions(chunk, sentences, local, localSentence) {
  const javaRows = hanlpRows(local);
  const hasHanlp = !!javaRows;
  const uieRows = Array.isArray(local?.uie?.rows) ? local.uie.rows : [];
  const people=[...maskedPeople(chunk.text), ...residences(chunk.text)];
  const amounts = hasHanlp ? [] : moneyEvidence(chunk.text);
  if (!hasHanlp && !uieRows.length && !people.length && !amounts.length) return [];
  const chars = Array.from(chunk.text), base = chunk.starts[0], hints = hasHanlp ? organizationHints(chunk.text) : [];
  hints.push(...people, ...amounts.map(({start,end})=>({start,end,label:"MONEY"})));
  for (const row of javaRows ?? []) {
    if (!Array.isArray(row)) continue;
    const [from, to, label] = row;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || !entityLabels.includes(label) ||
        from < base || to > base + chars.length || to <= from || to - from > 64) continue;
    hints.push({ start: from - base, end: to - base, label });
  }
  // Keep complete explicit numeric dates and monetary units. These are
  // suggestions, not automatic additions to the model's final selection.
  const pattern = /(?<![0-9.])(?:[0-9]{4}年(?:1[0-2]|0?[1-9])月(?:3[01]|[12][0-9]|0?[1-9])日|(?:人民币|[¥￥])?[0-9]+(?:\.[0-9]+)?(?:亿|万)?元)/gu;
  for (const match of hasHanlp ? chunk.text.matchAll(pattern) : []) {
    const start = Array.from(chunk.text.slice(0, match.index)).length;
    hints.push({ start, end: start + match[0].length, label: match[0].endsWith("元") ? "MONEY" : "TIME" });
  }
  const times = /(?<![0-9])(?:(?:清晨|早上|上午|中午|下午|晚上|凌晨)(?:[零一二三四五六七八九十两]{1,3}|[01]?[0-9]|2[0-3])点(?:半|[一二三四五六七八九十零]{1,3}分)?|(?:1[0-2]|0?[1-9])月(?:3[01]|[12][0-9]|0?[1-9])日|今天|昨天|明天|次日|第二天)/gu;
  for (const match of hasHanlp ? chunk.text.matchAll(times) : []) {
    const start = Array.from(chunk.text.slice(0, match.index)).length;
    const end = start + Array.from(match[0]).length;
    if (hints.some(h => h.label === "TIME" && h.start <= start && h.end >= end)) continue;
    hints.push({ start, end, label: "TIME" });
  }
  // Make the exact schedule anchors available even if the optional model misses
  // them. Explicit ranges and lists only; do not infer an omitted weekday.
  const schedules = /(?<![0-9])(?<![0-9][:：])(?:每周[一二三四五六日天](?:[、和及](?:周)?[一二三四五六日天])+(?:上午|下午|晚上)?|(?:2[0-3]|[01]?[0-9])(?:[:：][0-5][0-9])?\s*[-－—~～至]\s*(?:2[0-4]|[01]?[0-9])(?:[:：][0-5][0-9])?时)/gu;
  for (const match of hasHanlp ? chunk.text.matchAll(schedules) : []) {
    if (!validClockRanges(match[0])) continue;
    const start=Array.from(chunk.text.slice(0,match.index)).length;
    hints.push({start,end:start+Array.from(match[0]).length,label:"TIME"});
  }
  const ranges = sentences.map(s => {
    const start = positions(chunk.text, s.itemText)[s.occurrence];
    return { start, end: start + Array.from(s.itemText).length };
  });
  const result = [], seen = new Set(), emitted = [];
  const add = (start, end, label, source) => {
    if (seen.has(start + ":" + end)) return;
    const word = chars.slice(start, end).join("");
    if (!word.trim()) return;
    if (localSentence) result.push({word, label, start: base + start});
    else {
      const index = ranges.findIndex(r => r.start <= start && end <= r.end);
      if (index < 0) return;
      const nth = positions(sentences[index].itemText, word).indexOf(start - ranges[index].start);
      if (nth < 0) return;
      result.push({row:[word,label,index,nth], occurrence:positions(chunk.text,word).indexOf(start), ...(source ? {source} : {})});
    }
    seen.add(start + ":" + end);
    if (!source) emitted.push({start, end, label});
  };
  const timeHints = hints.filter(h=>h.label==="TIME");
  for (const { start, end, label } of hints.sort((a,b) => a.start - b.start || b.end - a.end)) {
    if (!localSentence && result.length >= 40) break;
    const word = chars.slice(start, end).join("");
    if (label === "ORGANIZATION" && /(?:移至|前往|走进|转到|到达|进入|迁至)/u.test(word)) continue;
    if (timeHints.some(h => h.start <= start && h.end >= end &&
      (h.start < start || h.end > end || label !== "TIME"))) continue;
    add(start,end,label);
  }
  // Append after existing hints, preserving their identifiers and cache order.
  // Do not let an overlapping inferred span displace a deterministic candidate.
  for (const [from,to,label] of uieRows) {
    if (!localSentence && result.length >= 40) break;
    const start=from-base, end=to-base;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start<0 || end>chars.length ||
        end<=start || !entityLabels.includes(label)) continue;
    // Reject candidates entirely inside an actually emitted same-category span.
    if (emitted.some(h=>h.label===label && h.start<=start && h.end>=end)) continue;
    add(start,end,label,"uie");
  }
  return result;
}

// Chunk text and retained words may match while document-relative NLP
// offsets differ. Compare only the usable, capped, chunk-local dictionaries.
export function mentionGroups(chunk, sentences, local) {
  if (chunk.starts.length === 1 || (!hanlpRows(local)?.length && !local?.uie?.rows?.length))
    return [{ ...chunk, hints: buildMentions(chunk, sentences, local) }];
  const groups = new Map();
  for (const start of chunk.starts) {
    const hints = buildMentions({ ...chunk, starts: [start] }, sentences, local);
    const key = JSON.stringify(hints);
    if (!groups.has(key)) groups.set(key, { ...chunk, starts: [], hints });
    groups.get(key).starts.push(start);
  }
  return [...groups.values()];
}

// JSON object keys in mentions are strings. Resolve only exact decimal IDs.
// Four-column literal quotes, including numeric dates, remain source text.
export function resolveEntity(row, hints, text) {
  const decimal = value => typeof value === "string" && /^(0|[1-9]\d*)$/.test(value);
  let id, label, sentence, occurrence, surface;
  if (Array.isArray(row)) {
    if (typeof row[0] === "string") {
      if (!decimal(row[0]) || row.length > 2) return row;
      if (row.length === 2 && text.includes(row[0])) {
        requireValue(!hints[Number(row[0])], "ambiguousEntityReference");
        return row;
      }
    }
    if (typeof row[0] !== "number" && !decimal(row[0])) return row;
    requireValue([1, 2, 4].includes(row.length), "invalidEntityShape");
    [id, label, sentence, occurrence] = row;
  } else if (row && typeof row === "object") {
    const ids = ["mentionId", "mentionIndex", "id"].filter(key => Object.hasOwn(row, key));
    if (!ids.length) return row;
    requireValue(ids.length === 1 && Object.keys(row).every(key =>
      [ids[0], "label", "sentenceIndex", "occurrence", "itemText"].includes(key)), "invalidEntityShape");
    id = row[ids[0]];
    ({ label, sentenceIndex: sentence, occurrence, itemText: surface } = row);
  } else id = row;
  if (decimal(id)) id = Number(id);
  requireValue(Number.isSafeInteger(id) && id >= 0, "invalidEntityShape");
  const source = hints[id]?.row;
  requireValue(source, "invalidEntityReference");
  const matches = (value, expected) => value === undefined || value === expected || value === String(expected);
  requireValue((surface === undefined || surface === source[0]) &&
    matches(sentence, source[2]) && matches(occurrence, source[3]), "conflictingEntityReference");
  return [source[0], label === undefined ? source[1] : label, source[2], source[3]];
}

// Recover one redundant ordinal only when the candidate ID, class, sentence,
// *unique* literal position in that sentence, and independent Java offsets all
// bind the same source occurrence. Never choose between competing real spans.
// A whole-block ordinal or an unmistakable one-based 1 can be normalized;
// arbitrary out-of-range numbers, wrong sentences, labels or surfaces cannot.
export function repairHybridEntityOrdinals(rows, chunk, sentences, hints, javaRows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 512 || !javaRows?.length) return null;
  const anchors = new Set(javaRows.map(r => JSON.stringify(r)));
  let changes = 0;
  const fixed = rows.map(row => {
    if (!Array.isArray(row) || row.length !== 4) return row;
    const [id,label,sentence,ordinal] = row;
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(ordinal) || ordinal < 1) return row;
    const h = hints[id], source = h?.row;
    if (!source || source[1] !== label || source[2] !== sentence || source[3] !== 0 ||
        !Number.isSafeInteger(sentence) || !sentences[sentence]) return row;
    const [word] = source, unit = sentences[sentence];
    const hits = positions(unit.itemText,word);
    if (hits.length !== 1) return row;
    const scope = positions(chunk.text,unit.itemText)[unit.occurrence];
    const starts = positions(chunk.text,word), at = scope + hits[0], length = Array.from(word).length;
    if (!Number.isSafeInteger(scope) || starts[h.occurrence] !== at ||
        !(ordinal === h.occurrence || ordinal === 1 && starts.length === 1) ||
        !chunk.starts.every(base => anchors.has(JSON.stringify([base+at,base+at+length,label])))) return row;
    changes++;
    return [id,label,sentence,0];
  });
  return changes ? {rows:fixed,changes} : null;
}

export function expandRole(value, hints, sentenceIndex, text) {
  if (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value) && !text?.includes(value) && hints[Number(value)]) value = Number(value);
  if (typeof value !== "number") return value;
  const hint = hints[value];
  requireValue(Number.isSafeInteger(value) && hint && hint.row[2] === sentenceIndex, "invalidEvidenceReference");
  return { itemText: hint.row[0], occurrences: [hint.occurrence] };
}
