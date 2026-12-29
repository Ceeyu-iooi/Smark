import {maskedPeople} from './personAlias.js';
export {maskedPeople};
import { timeEvidence } from "./timeEvidence.js";
import { reconcileMoney } from "./moneyEvidence.js";
import { convertItems, positions, toRaw } from "./contract.js";

// Try fixed compound endings before their shorter prefixes. A general
// longest-match rule would swallow intervening verbs and common nouns.
const institutionEndings = "律师事务所|人民法院|人民检察院|大学出版社|学院出版社|大学附属医院|学院附属医院|有限公司分公司|公司分公司|书店|出版社|有限公司|公司|集团|银行|研究院|研究所|大学|学院|医院|图书馆|博物馆|基金会";
const institution = new RegExp(`(?:${institutionEndings})$`, "u");
// A corporate suffix can itself be followed by another suffix (for example
// 银行有限公司 or 集团有限公司). Extend only through suffix vocabulary, never
// through arbitrary following words that could merge two organizations.
const institutionContinuation = /^(?:(?:集团|控股|股份|有限|责任|公司|银行|分公司|子公司|总行|分行))+/u;
// Inspect the preceding boundary without consuming it. A zero-width match
// at ^ must not hide a leading preposition or verb before the actual name.
const institutionCandidate = new RegExp(
  String.raw`(?<=^|[，。；：、！？“‘「『（【("'\s的在到与从由向给对朝往至]|\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?|代表|看见|加入|出席|访问|来到|前往)(?=([\p{Script=Han}A-Za-z0-9]{2,16}?(?:${institutionEndings})))`, "gu",
);
const generic = /^(?:由|这|那|一家|一所|当地|附近|本地|多家|其他|各大|两家|市内|我们|他们|大型|小型|知名|所有|部分|某|第一家|新开)/u;
function namedOrganization(word) {
  const stem = word.replace(institution, "");
  return stem !== word && /^[\p{Script=Han}A-Za-z0-9]{2,16}$/u.test(stem) &&
    !generic.test(stem) && !/[的了去在到与和把被从将是有家]/u.test(stem) &&
    !/(?:移至|走进|转到|迁至|搬到|附近|开了|参加|探访|经过|创办|成立|前往|参观|进入|离开|代表|遇见|看见|路过|开设|来到|喜欢|经营|一家|加入|出席|访问)/u.test(stem);
}

function completeInstitution(chars, start, word) {
  const size = Array.from(word).length;
  const continuation = chars.slice(start + size, start + size + 24).join("").match(institutionContinuation);
  if (!continuation) return word;
  const complete = chars.slice(start, start + size + Array.from(continuation[0]).length).join("");
  return namedOrganization(complete) ? complete : word;
}

// Only suggest names at lexical boundaries. A suffix alone is never sufficient.
export function organizationHints(text) {
  const rows = [];
  const chars = Array.from(text);
  let previousIndex = 0, codePointIndex = 0, coveredUntil = 0;
  for (const match of text.matchAll(institutionCandidate)) {
    // Track each zero-width match once. Gaps never include an earlier rejected
    // candidate, so long documents stay linear instead of rescanning prefixes.
    codePointIndex += Array.from(text.slice(previousIndex, match.index)).length;
    previousIndex = match.index;
    // An added boundary word can also occur inside a name (向日葵书店). It
    // must not create a shorter overlapping candidate after the full name.
    if (codePointIndex < coveredUntil) continue;
    const word = completeInstitution(chars, codePointIndex, match[1]);
    if (!namedOrganization(word)) continue;
    rows.push({ start: codePointIndex, end: codePointIndex + Array.from(word).length, label: "ORGANIZATION" });
    coveredUntil = rows.at(-1).end;
  }
  return rows;
}

// A complete weekly schedule is one time expression. Test only the exact,
// already grounded event role, never substrings of the surrounding sentence.
const weeklySchedule = /^每(?:周|星期)[一二三四五六日天](?:[、和及](?:周|星期)?[一二三四五六日天]){0,6}(?:凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|夜间)?$/u;

// Use only explicit residential addresses ending at an administrative boundary.
export function residences(text) {
  const rows=[];
  const pattern=/(?:住址|住所地|现住|居住于|住)[：: ]*((?:[一-龥]{2,4}省)?[一-龥]{2,5}市[一-龥]{1,6}[区县](?:[一-龥]{1,5}[乡镇])?)(?=[，,。；;\s]|$)/gu;
  for (const m of text.matchAll(pattern)) {
    if (/住|街道|公司|小区|社区|省.*省|市.*市/u.test(m[1])) continue;
    const start=Array.from(text.slice(0,m.index+m[0].length-m[1].length)).length;
    rows.push({start,end:start+Array.from(m[1]).length,word:m[1],label:"LOCATION"});
  }
  return rows;
}

// Reconcile after assembling all chunks in document coordinates.
export function reconcileEntities(text, items, relations, events) {
  items=reconcileMoney(text,items);
  const places=residences(text);
  const ordered=items.filter(i=>i.label==="LOCATION"&&i.spans.length===1).sort((a,b)=>a.spans[0].start-b.spans[0].start);
  let chain;
  for(const {itemText,spans:[span]} of ordered){
    if(chain?.end===span.start && /[省市区县州旗]$/u.test(chain.word) && /(?:市|区|县|州|旗|镇|乡|街道|村)$/u.test(itemText)){
      chain.word+=itemText;
      chain.end=span.end;
      if(!places.includes(chain))places.push(chain);
    }else chain={...span,word:itemText,label:"LOCATION"};
  }
  // Replace contained place fragments only when the complete address is free of conflicting evidence.
  for(const p of places){
    const overlaps=items.filter(i=>i.spans.some(s=>s.start<p.end&&s.end>p.start));
    if(overlaps.every(i=>i.label==="LOCATION"&&i.spans.length===1&&i.spans[0].start>=p.start&&i.spans[0].end<=p.end))
      items=items.filter(i=>!overlaps.includes(i));
  }
  const roles = new Set();
  const proposals = new Map();
  const evidencedOrganizations = new Set();
  const key = (start, word) => start + ":" + word;
  const add = (start, word, label) => proposals.set(key(start, word), { start, word, label });
  const aliases = maskedPeople(text);
  for(const row of places) add(row.start,row.word,row.label);
  for (const {start,word} of aliases) add(start,word,"PERSON");
  // A truncated same-start name must not block its explicitly introduced
  // numbered alias. Preserve complete names and conflicting categories.
  if (aliases.length) {
    const known = new Map(aliases.map(row => [row.start, row]));
    items = items.filter(item => {
      const span = item.spans[0], full = known.get(span.start);
      if (!full || item.label !== "PERSON" || item.spans.length !== 1 ||
          !full.word.startsWith(item.itemText) || !/^[0-9]+$/u.test(full.word.slice(item.itemText.length))) return true;
      return items.some(other => other !== item && other.spans.some(s => s.start < full.end && s.end > span.start) &&
        !(other.label === "PERSON" && other.itemText === full.word && other.spans[0].start === span.start));
    });
  }
  for (const { start, word } of timeEvidence(text)) add(start, word, "TIME");
  for (const role of [
    ...relations.flatMap(r => [r.subject, r.object]),
    ...events.flatMap(e => ["subject", "object", "location"].flatMap(k => e.roles[k] || [])),
  ]) {
    for (const span of role.spans) {
      roles.add(key(span.start, role.itemText));
      if (namedOrganization(role.itemText)) {
        evidencedOrganizations.add(role.itemText);
        add(span.start, role.itemText, "ORGANIZATION");
      }
    }
  }
  const chars = Array.from(text);
  const names = new Map();
  for (const item of items) {
    if (!names.has(item.itemText)) names.set(item.itemText, new Set());
    names.get(item.itemText).add(item.label);
  }
  // A verified role can contain both a place and a named venue. Only
  // propagate a location already identified as such elsewhere in this text.
  for (const { roles } of events) {
    for (const { itemText, spans } of roles.location || []) {
      const place = itemText.split("的", 1)[0];
      if (names.get(place)?.size === 1 && names.get(place).has("LOCATION"))
        for (const span of spans) add(span.start, place, "LOCATION");
    }
    for (const { itemText, spans } of roles.time || []) {
      if (/^(?:[0-9]{4}年[0-9]{1,2}月[0-9]{1,2}日|(?:[01]?[0-9]|2[0-3]):[0-5][0-9]|[一二三四五六七八九十两]{1,3}点)$/u.test(itemText) ||
          weeklySchedule.test(itemText))
        for (const span of spans) add(span.start, itemText, "TIME");
    }
  }
  for (const { start, end } of organizationHints(text)) {
    const word = chars.slice(start, end).join("");
    const labels = names.get(word);
    if (labels ? labels.size === 1 && labels.has("ORGANIZATION") : evidencedOrganizations.has(word))
      add(start, word, "ORGANIZATION");
  }
  for (const [word, labels] of names) {
    if (labels.size !== 1 || !labels.has("PERSON") || !/^\p{Script=Han}{2,4}$/u.test(word)) continue;
    for (const start of positions(text, word)) {
      const left = chars.slice(Math.max(0, start - 3), start).join("");
      const right = chars.slice(start + Array.from(word).length, start + Array.from(word).length + 5).join("");
      const personal = /(?:^$|[。！？；，、“\s和与向由]|同学|先生|女士|负责人)$/u.test(left) &&
        /^(?:说|表示|指出|认为|告诉|发言|签约|参加|宣布|介绍|和|与|又在|在|共同)/u.test(right);
      if (personal || roles.has(key(start, word)) && /^(?:先生|女士|教授|老师)/u.test(right))
        add(start, word, "PERSON");
    }
  }
  const occupied = new Uint8Array(chars.length);
  for (const { spans } of items) for (const s of spans) occupied.fill(1, s.start, s.end);
  const additions = [], offsets = new Map();
  for (const { start, word, label } of proposals.values()) {
    const end = start + Array.from(word).length;
    if (occupied.subarray(start, end).includes(1)) continue;
    if (!offsets.has(word)) offsets.set(word, positions(text, word));
    additions.push({ itemText: word, label, occurrence: offsets.get(word).indexOf(start) });
    occupied.fill(1, start, end);
  }
  if (!additions.length) return items;
  return convertItems("ner", [...toRaw("ner", items, text), ...additions], text)
    .sort((a, b) => a.spans[0].start - b.spans[0].start);
}
