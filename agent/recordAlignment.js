import {randomUUID} from "node:crypto";
import {convertItems, maxKeywordCount, positions, validateCoverage} from "./contract.js";
import {collectParties} from "./judgmentParties.js";
import {isCaseRecord} from "./localRecord.js";
import {timeEvidence} from "./timeEvidence.js";
import {residences, organizationHints} from "./entityEvidence.js";

// Restrict domain-specific preferences to records with actual procedural cues.
export const structuredRecord = text => isCaseRecord(text) &&
  /诉讼请求|(?:原告|被告).{0,20}(?:诉称|辩称)|经审理查明|本院(?:查明|认为|认定)|判决如下|民事判决书/u.test(text);

const terminology = /民间借贷|借款合同|还款协议|借款人|出借人|借款|借贷|借条|借据|欠条|欠款|还款|本息|本金|利息|利率|转账|违约金|担保|保证责任|连带责任|举证|质证|诉讼请求|诉讼费|案件受理费|诉讼代理人|法定代表人|原告|被告|抵押|债务|债权|追偿权/gu;
const generic = /^(?:本院|法院|原告|被告|双方|上述|本案|该案|本次|其中|一个|有关|关于|已经|认为|提出|向本院|人民币|诉称|辩称|年月日|事实|理由|以下|上述事实|委托|住所地?|出生|汉族|没有|依法|以及|请求|一份|本案中)$/u;
const overlaps = (a,b) => a.start < b.end && b.start < a.end;
const inside = (a,b) => b.start <= a.start && a.end <= b.end;

// Only join complete, touching HanLP tokens. No slicing a character off
// a neighbouring word, crossing whitespace, or changing a retained POS base.
export function recordTokens(text, words) {
  const spans = convertItems("segmentation",words,text).map(row=>row.spans[0]);
  const anchors = new Map();
  const points = new Uint32Array(text.length + 1);
  let offset=0, point=0;
  for (const char of text) {
    offset+=char.length;
    points[offset]=++point;
  }
  const add = (at,word,label) => {
    const start = points[at], end = points[at+word.length];
    if (!anchors.has(start) || anchors.get(start).end < end) anchors.set(start,{end,label});
  };
  for (const {word,index} of collectParties(text).names) add(index,word,"PROPN");
  for (const m of text.matchAll(terminology)) {
    if (/^(?:借款|还款|转账|担保|抵押|举证|质证)$/u.test(m[0])) continue;
    add(m.index,m[0],"NOUN");
  }
  const out=[];
  for (let i=0;i<words.length;i++) {
    const a=anchors.get(spans[i].start);
    let j=i;
    if (a) while (spans[j].end<a.end && spans[j+1]?.start===spans[j].end &&
        words[j+1].label!=="PUNCT") j++;
    if (!a || spans[j].end!==a.end) { out.push(words[i]); continue; }
    out.push({itemText:words.slice(i,j+1).map(w=>w.itemText).join(""),label:a.label});
    i=j;
  }
  return out;
}

// Both ranks are votes. Frequent grounded terms survive model omissions;
// a specific model-only phrase can displace a generic local word.
export function recordKeywords(text, local, remote=[]) {
  const lexicon = new Set(text.match(terminology) ?? []);
  const scores = new Map();
  for (const rows of [local,remote]) {
    for (const [i,{itemText:w}] of rows.entries()) {
      if (generic.test(w) || !/\p{L}/u.test(w) || Array.from(w).length<2) continue;
      scores.set(w,(scores.get(w)??0) + 1 + 1/(i+1));
    }
  }
  for (const w of lexicon) if (!generic.test(w)) scores.set(w,(scores.get(w)??0)+2);
  const ranked = [...scores].map(([word,score])=>{
    const hits=positions(text,word);
    return {word,score:score+Math.min(4,hits.length-1),first:hits[0]};
  }).sort((a,b)=>b.score-a.score || a.first-b.first);
  if (!ranked.length) return remote.length ? remote : local;
  return convertItems("keywords",ranked.slice(0,maxKeywordCount).map(x=>({itemText:x.word})),text);
}

// Short role references are not proper names. Place and date components
// have one canonical extent only where the full form is independently known.
export function recordEntities(text, items, local=[]) {
  const chars=Array.from(text);
  const addresses=residences(text);
  const dates=timeEvidence(text).filter(x=>/^\d{4}年\d{1,2}月\d{1,2}日$/u.test(x.word))
    .map(x=>({...x,end:x.start+Array.from(x.word).length}));
  const result=items.filter(item=>{
    const span=item.spans[0], w=item.itemText;
    if (item.label==="PERSON" || item.label==="ORGANIZATION") {
      if (/^(?:[向由在经至依到据诉]?本院|人民法院|法院|原告|被告|代理人|委托代理人|诉讼代理人|法定代表人|审判员|书记员|当事人|借款人|出借人|担保人|人民检察院|[一二三四五六七八九十\d]+日|[年月日]\S{0,2}法院)$/u.test(w)) return false;
      if (item.label==="PERSON" && /[县市区]$/u.test(w) && addresses.some(x=>inside(span,x))) return false;
    }
    const containers = item.label==="LOCATION"?addresses:item.label==="TIME"?dates:[];
    return !containers.some(x=>inside(span,x) && w!==x.word &&
      items.some(other=>other.label===item.label && other.spans[0].start===x.start && other.spans[0].end===x.end));
  });
  // A repeated, fully named institution is also evidence when the model
  // skips it. Never overwrite an overlapping, differently grounded entity.
  const orgs=organizationHints(text);
  const verified=new Set(orgs.map(r=>r.start+":"+r.end));
  for (const item of local) {
    const s=item.spans[0];
    if (item.label!=="ORGANIZATION" || !verified.has(s.start+":"+s.end) ||
        !/(?:公司|银行|大学|医院|研究院|研究所|事务所|检察院|法院)$/u.test(item.itemText) ||
        result.some(other=>overlaps(s,other.spans[0]))) continue;
    if (orgs.some(r=>r.start!==s.start && chars.slice(r.start,r.end).join("")===item.itemText))
      result.push(item);
  }
  return result.sort((a,b)=>a.spans[0].start-b.spans[0].start);
}

// Align fine-grained model fragments to whole thought units. Explicit
// headings take precedence; promote an otherwise unclassified unit only
// when every overlapping model fragment agrees on its discourse function.
export function recordSemantics(text, local, remote) {
  if (!local?.length || !remote.length) return remote;
  let i=0;
  const chars=Array.from(text);
  const result = local.flatMap(unit=>{
    if (unit.label!=="OTHER") return unit;
    const span=unit.spans[0], labels=new Set(), fragments=[];
    while (i<remote.length && remote[i].spans[0].end<=span.start) i++;
    for(let j=i;j<remote.length && remote[j].spans[0].start<span.end;j++) {
      const {label,spans:[s]}=remote[j];
      const start=Math.max(span.start,s.start), end=Math.min(span.end,s.end);
      const itemText=chars.slice(start,end).join("");
      if (!itemText.trim()) continue;
      labels.add(label);
      const previous=fragments.at(-1);
      if (previous?.label===label) previous.end=end;
      else fragments.push({start,end,label});
    }
    // Keep different functions within a sentence instead of losing them to OTHER.
    if (labels.size>1) return fragments.map(({start,end,label})=>{
      const itemText=chars.slice(start,end).join("");
      return {itemId:randomUUID(),itemText,label,spans:[{start,end,surfaceText:itemText}]};
    });
    return labels.size===1 ? {...unit,label:[...labels][0]} : unit;
  });
  validateCoverage("semantic",result,text);
  return result;
}

// Edits with different context windows can describe the same change.
// Compare the actual edited text, not just the labels or overlap.
export function alignCorrections(local, remote) {
  if (!local?.length) return remote;
  const result = [...remote];
  for (const proposed of local) {
    const span = proposed.spans[0];
    const related = result.filter(item=>overlaps(item.spans[0],span));
    if (!related.length) result.push(proposed);
    else if (related.length===1) {
      const other=related[0], range=other.spans[0];
      if (proposed.label!==other.label || !inside(span,range)) continue;
      const chars=Array.from(other.itemText);
      const corrected=chars.slice(0,span.start-range.start).join("") + proposed.suggestion +
        chars.slice(span.end-range.start).join("");
      if (corrected===other.suggestion) result[result.indexOf(other)]=proposed;
    }
  }
  return result.sort((a,b)=>a.spans[0].start-b.spans[0].start);
}
