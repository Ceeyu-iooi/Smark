import { posLabels,entityLabels } from "./contract.js";
import { normalizePos } from "./modelOutput.js";
import { canonicalTokenMatcher } from "./unicodeEvidence.js";
import { explicitModelSymbol } from "./modelSymbolPos.js";

const chineseUd = new Map(Object.entries({
  名词:"NOUN", 专有名词:"PROPN", 动词:"VERB", 形容词:"ADJ", 副词:"ADV", 代词:"PRON",
  数词:"NUM", 限定词:"DET", 介词:"ADP", 助动词:"AUX", 叹词:"INTJ",
  并列连词:"CCONJ", 从属连词:"SCONJ", 小品词:"PART", 标点:"PUNCT", 标点符号:"PUNCT", 符号:"SYM",
}));
const owns = (o,k) => Object.hasOwn(o,k);
const same = (a,b) => a.length===b.length && a.every((v,i)=>v===b[i]);
const known = new Set(posLabels);

// Read only explicit word/tag encodings, never numbers, inferred offsets, extra
// columns, or ambiguous labels (e.g. 连词 says nothing about CCONJ vs SCONJ).
function tokenRows(value) {
  if (!Array.isArray(value)) return null;
  const words=[], tags=[];
  for (const row of value) {
    let word, tag;
    if (typeof row==="string") word=row;
    else if (Array.isArray(row) && row.length>=1 && row.length<=2) [word,tag]=row;
    else if (row && !Array.isArray(row) && typeof row==="object") {
      const w=["word","text"].filter(k=>owns(row,k)), t=["pos","label"].filter(k=>owns(row,k));
      if (w.length!==1 || t.length>1 || Object.keys(row).length!==w.length+t.length) return null;
      word=row[w[0]]; if(t.length) tag=row[t[0]];
    } else return null;
    if(typeof word!=="string" || !word.length) return null;
    words.push(word); tags.push(tag);
  }
  return {words,tags};
}

function exactWords(words,text) {
  let cursor=0;
  for (const word of words) {
    if (typeof word!=="string" || !word || /\s/u.test(word) ||
        (/\p{P}/u.test(word) && !/^\p{P}$/u.test(word))) return false;
    while(cursor<text.length && /\s/u.test(text[cursor])) cursor++;
    if (!text.startsWith(word,cursor)) return false;
    cursor+=word.length;
  }
  return /^\s*$/u.test(text.slice(cursor));
}
// A cold duplicate reply may echo NFC-equivalent spelling. Prove a 1:1
// map from each echoed word to the next whole source grapheme range, with
// every punctuation cell explicitly and literally present. Positions remain
// source positions; this does not inherit groundTokens' punctuation repair.
function canonicalSourceWords(text) {
  const chars=Array.from(text);
  let match;
  return words=>{
    let cursor=0;
    const result=[];
    for(const word of words) {
      if (typeof word!=="string" || !word || !word.isWellFormed() || /\s/u.test(word) ||
          (/\p{P}/u.test(word) && !/^\p{P}$/u.test(word))) return null;
      while(cursor<chars.length && /\s/u.test(chars[cursor])) cursor++;
      match ??= canonicalTokenMatcher(text);
      const source=match(word,cursor);
      if (!source || source.end<=cursor || /\s/u.test(source.word) ||
          (/\p{P}/u.test(source.word) && source.word!==word)) return null;
      result.push(source.word);
      cursor=source.end;
    }
    return chars.slice(cursor).every(c=>/\s/u.test(c)) ? result : null;
  };
}

// Punctuation cannot be a lexical word containing a letter or number.
// Use the same source-surface check for compact, native and cached replies.
export function modelPosSurfaceCompatible(word,label) {
  return label !== "PUNCT" || !/[\p{L}\p{N}]/u.test(word);
}

function tagFor(word,tag) {
  if (explicitModelSymbol(word,tag)) return "SYM";
  if (typeof tag!=="string" || !tag.trim()) return null;
  const raw=tag.trim(), mapped=chineseUd.get(raw) ?? raw;
  if (/^\p{P}$/u.test(word))
    return /^(?:PUNCT|PU|W)$/iu.test(mapped) ? "PUNCT" : null;
  if (entityLabels.includes(String(mapped).toUpperCase())) return null;
  const value=normalizePos(word,mapped);
  if (!modelPosSurfaceCompatible(word,value)) return null;
  return known.has(value) ? value : null;
}

// The source independently determines a punctuation cell. Preserve the legacy
// deterministic normalization only when redundant compact streams all echoed the
// same known tag for that exact punctuation. WP has incompatible meanings across
// tagsets; permit raw agreement, not an alias or lexical interpretation.
function agreesOnPunctuation(streams,index) {
  const key = value=>typeof value === "string" ? value.trim().toUpperCase() : "";
  const first=key(streams[0][index]);
  if (!first || !streams.every(stream=>key(stream[index])===first)) return false;
  return first === "WP" || known.has(normalizePos("",chineseUd.get(first) ?? first));
}

// This is a fallback for *pure-model POS* serialization variants. The normal
// tuple/compact reply keeps its existing parser, cache and grounding rules.
// No provider request, dictionary or re-tokenization is performed here.
export function readModelPos(payload,text,fixed,allowTaggedEcho=false) {
  const primary=tokenRows(payload.tokens);
  const records=Array.isArray(payload.pos) && !payload.pos.every(x=>typeof x==="string") ? tokenRows(payload.pos) : null;
  const separate=Array.isArray(payload.segmentation) && payload.segmentation.every(x=>typeof x==="string") ? payload.segmentation : null;
  const compactKeys=["posLabels","pos_labels","pos"].filter(k=>owns(payload,k));
  const nativeTags=primary?.tags.some(t=>t!==undefined) ? primary.tags : null;
  // A joint response can duplicate the entire [word, UD] stream under
  // segmentation. Only an exact, complete copy qualifies. Never infer a tag,
  // relax the retained-word check, or ignore another POS representation.
  if (allowTaggedEcho && !fixed?.length && !compactKeys.length && primary?.words.length &&
      Array.isArray(payload.segmentation) && payload.segmentation.length===primary.words.length &&
      payload.tokens.every((row,i)=>{
        const copy=payload.segmentation[i];
        return Array.isArray(row) && row.length===2 && Array.isArray(copy) && copy.length===2 &&
          row[0]===copy[0] && row[1]===copy[1] && known.has(row[1]) && tagFor(row[0],row[1])===row[1];
      }) && exactWords(primary.words,text)) {
    return {tokens:primary.words.map((word,i)=>[word,primary.tags[i]])};
  }
  // The new single-compact NFC case requires a complete inline stream.
  // Existing literal partial echoes still use their unchanged comparison.
  const coldNativePair = !fixed?.length && compactKeys.length===1 &&
    nativeTags?.every(tag=>typeof tag==="string" && tag.trim().length>0);
  const canonical = !fixed?.length && (compactKeys.length>1 || coldNativePair) ? canonicalSourceWords(text) : null;
  let usedCanonical=false;
  const grounded = value=>{
    if (!value || exactWords(value,text)) return value;
    const anchored=canonical?.(value);
    if (anchored) usedCanonical=true;
    return anchored;
  };
  const echoes=[primary?.words,separate,records?.words];
  // Preserve the existing literal segmentation when another echo disagrees.
  const words=fixed?.length ? fixed : echoes.find(value=>value && exactWords(value,text)) ??
    (canonical && echoes.map(grounded).find(Boolean));
  if (!words?.length || !exactWords(words,text)) return null;
  const agrees = value=>{
    const source=grounded(value);
    return source && same(words,source);
  };
  // A short explicit vector is evidence of a failed POS layer, not permission
  // for legacy punctuation repair to replace every tag. Only apply this on a
  // complete independent word stream; the ordinary valid vector is unchanged.
  const wrongCompactCount = !fixed?.length && !owns(payload,"tokens") &&
    compactKeys.length===1 && compactKeys[0]==="posLabels" &&
    Array.isArray(payload.posLabels) && payload.posLabels.length!==words.length;
  const usesVariant=wrongCompactCount ||
    (Array.isArray(payload.tokens) && payload.tokens.some(row=>!Array.isArray(row))) ||
    (compactKeys.length > 1) ||
    (primary && compactKeys.length) ||
    (primary && owns(payload,"segmentation") && (!separate || !same(primary.words,separate))) ||
    ((!nativeTags && !owns(payload,"posLabels")) && (owns(payload,"pos") || owns(payload,"pos_labels"))) ||
    [nativeTags,payload.posLabels,payload.pos_labels].some(v=>Array.isArray(v) && v.some(t=>typeof t==="string" && chineseUd.has(t.trim())));
  if (!usesVariant) return null;

  // A bad label stream cannot erase separately verified segmentation.
  const fail=error=>({tokens:words.map(w=>[w]),error});
  if (owns(payload,"tokens") && (!primary || !agrees(primary.words)) ||
      owns(payload,"segmentation") && (!separate || !agrees(separate)))
    return fail("retainedSegmentationMismatch");
  const streams=[];
  const partialEcho = nativeTags?.some(tag=>tag===undefined);
  if (nativeTags && !partialEcho) streams.push(nativeTags);
  for (const key of compactKeys) {
    const value=payload[key];
    if (key==="pos" && records) {
      if (!agrees(records.words)) return fail("retainedSegmentationMismatch");
      streams.push(records.tags);
    } else if (Array.isArray(value) && value.every(t=>typeof t==="string")) streams.push(value);
    else return fail("invalidPos");
  }
  if (!streams.length) return fail("invalidPos");
  if (streams.some(s=>s.length!==words.length)) return fail("posCountMismatch");
  const duplicateCompact = !primary && owns(payload,"posLabels") && compactKeys.length>1 && streams.length>1;
  const sourcePunctuation = words.map((word,i)=>{
    if (!/^\p{P}$/u.test(word)) return false;
    if (duplicateCompact) return agreesOnPunctuation(streams,i);
    // Preserve deterministic source punctuation on the newly bound NFC pair,
    // but only when the complete explicit inline and compact tags agree.
    return coldNativePair && usedCanonical && agreesOnPunctuation(streams,i);
  });
  const labelFor = (tag,i)=>sourcePunctuation[i] && !explicitModelSymbol(words[i],tag) ? "PUNCT" : tagFor(words[i],tag);
  let accepted;
  for (const stream of streams) {
    const labels=stream.map(labelFor);
    if (labels.includes(null) || accepted && !same(labels,accepted)) return fail("invalidPos");
    accepted=labels;
  }
  // Fixed-word retries can echo a subset of labels alongside a complete vector.
  // Missing inline tags provide no evidence; every supplied one must agree.
  if (partialEcho && nativeTags.some((tag,i)=>tag!==undefined && tagFor(words[i],tag)!==accepted[i]))
    return fail("invalidPos");
  return {tokens:words.map((word,i)=>[word,accepted[i]])};
}
