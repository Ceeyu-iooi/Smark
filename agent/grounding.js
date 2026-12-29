import { positions, requireValue } from "./contract.js";
import { canonicalTokenMatcher } from "./unicodeEvidence.js";
import { explicitModelSymbol } from "./modelSymbolPos.js";

/** Only model-added punctuation can be discarded. Every original nonspace character still must match. */
export function groundTokens(tuples, text, { canonical = true, preserveModelSymbols = false } = {}) {
  requireValue(Array.isArray(tuples), "missingTokens");
  const chars = Array.from(text),
    result = [];
  const attestedSymbols = [];
  let cursor = 0, matchCanonical, repairedPunctuation = false;
  const whitespace = () => {
    while (cursor < chars.length && /\s/u.test(chars[cursor])) cursor++;
  };
  for (const tuple of tuples) {
    requireValue(
      Array.isArray(tuple) && typeof tuple[0] === "string" && tuple[0],
      "invalidToken",
    );
    // Whitespace is source layout, not a lexical token. It is retained in the original and spans.
    if (/^\s+$/u.test(tuple[0])) continue;
    for (const piece of tuple[0].match(/[^\s\p{P}]+|\p{P}/gu) || []) {
      whitespace();
      if (/^\p{P}$/u.test(piece)) {
        if (chars[cursor] === piece) {
          // A composite tuple or reinserted mark did not supply this label.
          const explicit = preserveModelSymbols && tuple[0] === piece && explicitModelSymbol(piece,tuple[1]);
          if (explicit) attestedSymbols.push(result.length);
          result.push([piece, explicit ? "SYM" : "PUNCT"]);
          cursor++;
        } else repairedPunctuation = true;
        continue;
      }
      while (cursor < chars.length && /^\p{P}$/u.test(chars[cursor])) {
        repairedPunctuation = true;
        result.push([chars[cursor++], "PUNCT"]);
        whitespace();
      }
      const end = cursor + Array.from(piece).length;
      if (chars.slice(cursor, end).join("") === piece) {
        result.push([piece, tuple[1]]);
        cursor = end;
        continue;
      }
      if (canonical) matchCanonical ??= canonicalTokenMatcher(text);
      const recovered = matchCanonical?.(piece, cursor);
      requireValue(recovered, "tokenMismatch", "分词词面或顺序与原文不符。");
      result.push([recovered.word, tuple[1]]);
      cursor = recovered.end;
    }
  }
  whitespace();
  while (cursor < chars.length && /^\p{P}$/u.test(chars[cursor])) {
    repairedPunctuation = true;
    result.push([chars[cursor++], "PUNCT"]);
    whitespace();
  }
  requireValue(cursor === chars.length, "incompleteTokens");
  // Repaired layout is still valid segmentation, but may not pin a reported
  // symbol to a unique occurrence (e.g. one echoed % for source %%).
  if (repairedPunctuation) for (const index of attestedSymbols) result[index][1] = "PUNCT";
  return result;
}
/** Prefer a complete set of exact positions. Otherwise source order can
 * repair missing/out-of-range ordinals, but never override a valid conflicting one. */
export function groundOrdered(raw, text) {
  const quotes = new Map(), groups = new Map();
  const entries = raw.map(item => {
    if (!quotes.has(item.itemText)) quotes.set(item.itemText,positions(text,item.itemText));
    const starts = quotes.get(item.itemText);
    const explicit = Number.isSafeInteger(item.occurrence) && item.occurrence >= 0 &&
      item.occurrence < starts.length ? item.occurrence : null;
    const entry={item,starts,explicit,size:Array.from(item.itemText).length};
    if (!groups.has(item.itemText)) groups.set(item.itemText,[]);
    groups.get(item.itemText).push(entry);
    return entry;
  });
  // Some providers number repeated quotes starting at one. Only a complete
  // permutation of every original occurrence proves the alternate convention.
  for (const group of groups.values()) {
    const count=group[0].starts.length;
    const indexes=group.map(entry=>entry.item.occurrence);
    if (count>1 && group.length===count && new Set(indexes).size===count &&
        indexes.every(no=>Number.isSafeInteger(no) && no>=1 && no<=count))
      group.forEach(entry=>{entry.explicit=entry.item.occurrence-1;});
  }
  const fullyAnchored = entries.every(entry=>entry.explicit!==null);
  if (fullyAnchored) {
    entries.sort((a,b)=>a.starts[a.explicit]-b.starts[b.explicit]);
  }
  let cursor = 0;
  return entries.map(({item,starts,explicit,size}) => {
    const occurrence = explicit ?? starts.findIndex(start=>start>=cursor);
    requireValue(occurrence>=0 && starts[occurrence]>=cursor,"orderedSourceMismatch");
    // In an incomplete index set, an explicit item cannot skip the same quote
    // ahead of the current cursor; that would ambiguously move labels.
    if (explicit!==null && !fullyAnchored)
      requireValue(starts.findIndex(start=>start>=cursor)===explicit,"orderedSourceMismatch");
    cursor=starts[occurrence]+size;
    return {...item,occurrence};
  });
}
// Bare 未 can be part of ordinary words such as 未来. Limit shorthand
// status markers to a closed set of literal workflow actions.
const workflowStatusActions = /^(?:还款|偿还|归还|清偿|履行|付款|支付|扣款|转账|汇款|退款|开具|验收|签约|交付|发货|提交|审批)$/u;
const incompleteWorkflow = /(?:(?:仍|尚|还|并|暂)?未(?:能)?(?:完成)?|(?:尚|还|并)?没有完成)$/u;

/** Reject only a literal, unambiguous affirmative event contradicted by its own evidence.
 * Not a general negation classifier: two mentions, reported speech, or double
 * negation still require the provider/editor to distinguish the occurrences. */
export function clearlyNegatedAssertion(item) {
  const label = item.label?.trim();
  if (!label || !/^[\p{Script=Han}]{2,12}$/u.test(label)) return;
  const hits = positions(item.itemText, label);
  if (hits.length !== 1) return;
  const prefix = Array.from(item.itemText).slice(0, hits[0]).join("").trimEnd();
  const match = prefix.match(/(?:并不是|还没有|尚没有|一直没有|并没有|未发生|没有发生|并非|不是|尚未|并未|未曾|未能|从未|绝未|未予|没有)$/u)
    ?? (workflowStatusActions.test(label) && prefix.match(incompleteWorkflow));
  if (!match) return;
  const preceding = prefix.slice(0, match.index).trimEnd();
  if (/(?:并非|并不|不是|并不是|不能说|不能认定|否认|(?:没有|没|未|并未)(?:说|称|表示))$/u.test(preceding)) return;
  return true;
}

/** Only an explicit if/then structure counts, not a general future
 * prediction. A consequent must have a modal immediately before its exact
 * predicate; later comma/semicolon clauses and repeated predicates stay open. */
export function clearlyConditionalAssertion(item) {
  const label=item.label?.trim();
  if (!label || !/^[\p{Script=Han}]{2,12}$/u.test(label)) return false;
  const text=item.itemText.trimStart();
  if (!/^(?:[“‘「『]\s*)?(?:如果|假如|倘若|要是|一旦|只要)/u.test(text)) return false;
  const comma=text.search(/[，,]/u);
  if (comma<0) return false;
  const antecedent=text.slice(0,comma);
  const remaining=text.slice(comma+1).trimStart();
  // Only inspect the first consequent clause: a second comma or semicolon
  // can move on to a separate, already completed assertion.
  const consequent=remaining.split(/[，,；;。！？!?\r\n]/u,1)[0];
  const modal=consequent.match(/^(?:那么|则)?[\p{Script=Han}]{0,12}?(?:才会|将会|就会|则会|才能|便会|即可|就能|才可|方可)/u);
  if(!modal) return false;
  if(antecedent.includes(label) && !remaining.includes(label)) return true;
  if(antecedent.includes(label) || positions(text,label).length!==1) return false;
  const modeledAction=consequent.slice(modal[0].length).trimStart();
  return modeledAction.startsWith(label);
}

const paymentDocuments=/^(?:[“‘「『]\s*)?(?:(?:本|该|一张|一份|电子|纸质|待审核的)){0,3}(付款|支付|汇款|转账|退款|报销)(?:申请单|审批单|清单|计划|预算|通知|单)(?:上|内|中|里)?(?:仅仅|只|仅)?(?:列出|列明|写明|填有|填写|载明|记载|记录|标注|显示|注明|展示)/u;
const settlementEvidence=/(?:已到账|已经到账|扣款成功|扣款完成|资金(?:已)?汇出|(?:已|已经)入账|已结算|交易成功|(?:已|已经)付款|(?:已|已经)支付|(?:已|已经)退款|退款成功|(?:已|已经)汇款|(?:已|已经)转账|实际扣款|实扣|实收|付款完成|付款成功|支付完成|支付成功)/u;

/** A form listing amounts does not assert the action named in its title.
 * Limit this to literal transfer labels at the start of documentary evidence,
 * and preserve any candidate accompanied by explicit settlement evidence. */
export function clearlyDocumentOnlyPayment(item) {
  const label=item.label?.trim();
  const text=item.itemText.trimStart();
  const named=paymentDocuments.exec(text);
  return Boolean(named && label===named[1] &&
    positions(text,label).length===1 && !settlementEvidence.test(text));
}

// A dated list is a narrower case than general prosaic clauses. Each
// segment must be an entire "date, actor + action + object" for the same
// actor and literal action. Never fill missing times or borrow a neighbor's.
const datedEntry = /^((?:周[一二三四五六日天]|星期[一二三四五六日天]|(?:[0-9]{4}年)?[0-9]{1,2}月[0-9]{1,2}日)(?:上午|下午|晚上)?)[，,]([\p{Script=Han}0-9]+)$/u;
export function datedEventRoles(entry, text) {
  const { roles, itemText, label } = entry;
  if (!roles || Object.keys(roles).length !== 3 || !/[；;]/u.test(itemText) ||
      !/^[\p{Script=Han}]{2,8}$/u.test(label)) return;
  const keys = ["time", "subject", "object"];
  if (!keys.every(key => roles[key]?.length === 1 && typeof roles[key][0] === "string" &&
      /^[\p{Script=Han}0-9]+$/u.test(roles[key][0]))) return;
  const [time, subject, object] = keys.map(key => roles[key][0]);
  const prefix = subject + label;
  const base = positions(text, itemText)[entry.occurrence ?? 0];
  if (!Number.isInteger(base)) return;
  const matches = [];
  let start = base;
  for (const part of itemText.replace(/。$/u, "").split(/[；;]/u)) {
    const match = datedEntry.exec(part);
    if (!match || !match[2].startsWith(prefix) || match[2].length === prefix.length ||
        positions(match[2], label).length !== 1) return;
    if (match[1] === time && match[2] === prefix + object) matches.push(start);
    start += Array.from(part).length + 1;
  }
  requireValue(matches.length === 1, "ambiguousRole");
  const actorStart = matches[0] + Array.from(time).length + 1;
  const starts = [matches[0], actorStart, actorStart + Array.from(prefix).length];
  return Object.fromEntries(keys.map((key, index) => {
    const word = roles[key][0];
    const occurrence = positions(text, word).indexOf(starts[index]);
    requireValue(occurrence >= 0, "invalidRoleOccurrence");
    return [key, [{ itemText: word, occurrences: [occurrence] }]];
  }));
}

// Repeated time/place words must belong to the very same action. Match the
// entire clause, with no dropped modifiers, inferred arguments or reordering.
export function scopedEventMatches(entry, text) {
  const { roles, label, itemText } = entry;
  if (!roles?.subject || (!roles.time && !roles.location) ||
      typeof label !== "string" || !/^[\p{Script=Han}]{2,12}$/u.test(label)) return [];
  const fields = Object.keys(roles);
  if (!fields.every(key => ["subject","time","location","object"].includes(key) &&
      roles[key].length === 1 && typeof roles[key][0] === "string" &&
      /^[\p{L}\p{N}·]+$/u.test(roles[key][0]))) return [];
  if (!fields.some(key => positions(itemText,roles[key][0]).length > 1)) return [];
  const base = positions(text,itemText)[entry.occurrence ?? 0];
  if (!Number.isInteger(base)) return [];
  const offsets = {};
  let expected = "";
  const append = key => {
    offsets[key] = Array.from(expected).length;
    expected += roles[key][0];
  };
  if (roles.time) append("time");
  append("subject");
  if (roles.location) { expected += "在"; append("location"); }
  expected += label;
  if (roles.object) append("object");
  const matches = [];
  for (const clause of itemText.matchAll(/[^，,；;。！？!?\r\n]+/gu)) {
    const prefix = clause[0].match(/^[\s“「『]+/u)?.[0] ?? "";
    const body = clause[0].slice(prefix.length).replace(/[\s”」』]+$/u,"");
    if (body !== expected) continue;
    const start = base + Array.from(itemText.slice(0,clause.index + prefix.length)).length;
    matches.push(Object.fromEntries(fields.map(key => {
      const word = roles[key][0];
      const occurrence = positions(text,word).indexOf(start + offsets[key]);
      requireValue(occurrence >= 0, "invalidRoleOccurrence");
      return [key,[{itemText:word,occurrences:[occurrence]}]];
    })));
  }
  return matches;
}

export function scopedEventRoles(entry, text) {
  const matches = scopedEventMatches(entry, text);
  requireValue(matches.length <= 1, "ambiguousRole");
  return matches[0];
}

/** Match a literal active, 把 or 被 clause, constrained by any single explicit anchor.
 * Never choose between multiple matches or rewrite an indexed reference. */
export function clauseActors(entry, subjectRef, objectRef, text) {
  const literal = ref => typeof ref === "string";
  if (!literal(subjectRef) && !literal(objectRef)) return null;
  const surface = ref => literal(ref) ? ref :
    Array.isArray(ref?.occurrences) && ref.occurrences.length === 1 ? ref.itemText : null;
  const subject = surface(subjectRef), object = surface(objectRef);
  if (typeof subject!=="string" || typeof object!=="string" || !subject.trim() ||
      !object.trim() || subject===object || typeof entry.label!=="string" ||
      !/^[\p{Script=Han}]{2,12}$/u.test(entry.label)) return null;
  const label=entry.label, evidence=entry.itemText;
  if (positions(evidence,subject).length<2 && positions(evidence,object).length<2) return null;
  const evidenceStart=positions(text,evidence)[entry.occurrence??0];
  if (!Number.isInteger(evidenceStart)) return null;
  const matches=[];
  for (const m of evidence.matchAll(/[^，,；;。！？!?\r\n]+/gu)) {
    const clause=m[0];
    const first=clause.indexOf(label);
    if (first<0 || clause.indexOf(label,first+label.length)>=0) continue;
    const before=clause.slice(0,first).trimEnd();
    const afterRaw=clause.slice(first+label.length);
    const after=afterRaw.trimStart();
    const suffix=after.trimEnd().replace(/[”’」』]+$/u,"").trimEnd();
    // Exact disposal/passive constructions can resolve duplicate arguments in either order.
    // Do not cross negation, modality, a different verb, or a modifier of either noun.
    const intro=before.match(/^[\s“「『]*(?:(?:随后|之后|接着|次日|当天|当日)\s*)?/u)[0];
    const bare=before.slice(intro.length);
    const disposal=bare===subject+"把"+object||bare===subject+"将"+object;
    const passive=bare===object+"被"+subject;
    let subjectStart,objectStart;
    if((disposal||passive)&&["","了","过"].includes(suffix)){
      const start=evidenceStart+Array.from(evidence.slice(0,m.index)+intro).length;
      subjectStart=passive?start+Array.from(object).length+1:start;
      objectStart=passive?start:start+Array.from(subject).length+1;
    }else{
      if (!before.endsWith(subject) ||
        !/^[\p{P}\p{S}\p{Cf}\s]*(?:(?:随后|之后|接着|次日|当天|当日)\s*)?$/u.test(before.slice(0,before.length-subject.length)) ||
        ![object,"了"+object,"过"+object].includes(suffix)) continue;
      const clauseStart=evidenceStart+Array.from(evidence.slice(0,m.index)).length;
      subjectStart=clauseStart+Array.from(before.slice(0,before.length-subject.length)).length;
      objectStart=clauseStart+Array.from(clause.slice(0,first+label.length)).length+
      Array.from(afterRaw.slice(0,afterRaw.length-after.length)).length+(suffix===object?0:1);
    }
    const subjectOccurrence=positions(text,subject).indexOf(subjectStart);
    const objectOccurrence=positions(text,object).indexOf(objectStart);
    if (subjectOccurrence<0 || objectOccurrence<0 ||
        (!literal(subjectRef) && subjectRef.occurrences[0]!==subjectOccurrence) ||
        (!literal(objectRef) && objectRef.occurrences[0]!==objectOccurrence)) continue;
    matches.push([literal(subjectRef) ? {itemText:subject,occurrences:[subjectOccurrence]} : subjectRef,
                  literal(objectRef) ? {itemText:object,occurrences:[objectOccurrence]} : objectRef]);
  }
  return matches.length===1 ? matches[0] : null;
}


/** A conservative loan construction: A [at venue] 向/从 B 借了《title》.
 * Top-level semicolons separate candidate clauses; do not split titles or
 * quoted material. This is deliberately not a generic event parser. */
export function placeBorrowRoles(entry,text) {
  const label=entry.label;
  if (!["借","借书","借阅","借入","借给","借出"].includes(label)) return entry;
  const roles=entry.roles;
  const subject=roles ? roles.subject?.length===1 && roles.subject[0] : entry.subject;
  const object=roles ? undefined : entry.object;
  const words=roles ? Object.values(roles).flat() : [subject,object];
  if (typeof subject!=="string" || !/^[\p{Script=Han}]{2,12}$/u.test(subject) ||
      words.some(w=>typeof w!=="string" || !w.trim())) return entry;
  if (!roles && (!/^[\p{Script=Han}]{2,12}$/u.test(object) || subject===object)) return entry;

  const evidence=entry.itemText;
  const start=positions(text,evidence)[entry.occurrence??0];
  if (!Number.isInteger(start)) return entry;
  const chars=Array.from(evidence);
  const closing=new Map([["《","》"],["“","”"],["‘","’"],["「","」"],["『","』"],["（","）"],["(",")"]]);
  const stack=[], parts=[];
  let left=0;
  for(let i=0;i<chars.length;i++){
    const ch=chars[i];
    if(stack.length && ch===stack.at(-1)) stack.pop();
    else if(closing.has(ch)) stack.push(closing.get(ch));
    else if(!stack.length && /[；;]/u.test(ch)){
      parts.push({text:chars.slice(left,i).join(""),left});
      left=i+1;
    }
  }
  if(stack.length) return entry; // Unbalanced punctuation is not a reliable boundary.
  parts.push({text:chars.slice(left).join(""),left});
  const actors=/^(?<who>[\p{Script=Han}]{2,12}?)(?:在[\p{Script=Han}]{2,20}?(?:图书馆|资料室|阅览室|书店|馆|室))?(?:向|从)(?<other>[\p{Script=Han}]{2,12}?)借(?:了|阅了?|入了?)?(?<book>《[^《》\r\n]+》)[。！？!?]?$/u;
  const time=/^(?:[\p{S}\s]*(?:(?:\d{1,2}月\d{1,2}[日号]|星期[一二三四五六日天]|周[一二三四五六日天]|同日|当日|次日|当天|今天|昨日|昨天|随后)(?:上午|中午|下午|晚上|早晨|凌晨)?))$/u;
  const shapes=[];
  for(const part of parts){
    const trimmed=part.text.trim();
    const comma=trimmed.search(/[，,]/u);
    let clause=trimmed;
    if(comma>=0){
      if(!time.test(trimmed.slice(0,comma).trim())) continue;
      clause=trimmed.slice(comma+1).trimStart();
    }
    const match=actors.exec(clause);
    if(match?.groups.who===subject && (roles || match.groups.other===object))
      shapes.push({part,match:match.groups});
  }
  if(!shapes.length) return entry;
  const opposite=["借给","借出"].includes(label);
  // A competing true “lend” statement in the same cited evidence must not
  // be rewritten. For a relation, the literal A-from-B construction proves
  // “borrow” only after the complete unique clause and both actors match.
  if(opposite && /借给|借出/u.test(evidence)) return entry;
  requireValue(!opposite || (!roles && subject.length<=4 && object.length<=4),"contradictedLoanDirection");
  const matching=shapes.filter(({part,match})=>{
    if(roles?.object?.length && !roles.object.every(w=>[match.book,match.other].includes(w))) return false;
    return words.every(w=>positions(part.text,w).length===1);
  });
  requireValue(matching.length===1,"ambiguousLoanClause");
  const {part,match}=matching[0];
  const ref=w=>{
    const offset=positions(part.text,w)[0];
    const occurrence=positions(text,w).indexOf(start+part.left+offset);
    requireValue(occurrence>=0,"invalidRoleOccurrence");
    return {itemText:w,occurrences:[occurrence]};
  };
  if(!roles) return {...entry,label:opposite?"借":label,subject:ref(subject),object:ref(object)};
  // For literal borrow-book events, a lender is not the thing borrowed.
  // Infer only the sole exact book title of this already matched clause;
  // never rewrite multiple objects, an explicit location, or another label.
  const correctObject=roles.object?.length===1 && roles.object[0]===match.other &&
    match.who.length<=4 && match.other.length<=4 && positions(part.text,match.book).length===1;
  return {...entry,roles:Object.fromEntries(Object.entries(roles).map(([key,ws])=>
    [key,(key==="object" && correctObject?[match.book]:ws).map(ref)]))};
}

const quoteAspectForms = (a,label,b) => ["", "了", "过"].map(aspect => a+label+aspect+b);
const decorativePrefix = /^\p{Extended_Pictographic}\uFE0F?\s*/u;

/** Only legacy rows with this ambiguous alternating or repeated layout could
 * have lost a quoted clause. Unrelated model and local cache entries stay valid. */
function activePairClauses(entry) {
  const {roles, label, itemText} = entry ?? {};
  if (roles && (Object.keys(roles).length !== 2 || roles.subject?.length !== 1 || roles.object?.length !== 1)) return;
  const word = role => typeof role === "string" ? role : role?.itemText;
  const from = word(roles ? roles.subject[0] : entry?.subject), to = word(roles ? roles.object[0] : entry?.object);
  if (![from,to].every(x => typeof x === "string" && /^[\p{L}\p{N}·]+$/u.test(x)) ||
      from === to || typeof label !== "string" || !/^[\p{Script=Han}]{2,12}$/u.test(label) || typeof itemText !== "string") return;
  const parts = itemText.replace(/[。！？!?]$/u,"").split(/[，,；;]/u);
  if (parts.length < 2) return;
  return {parts:parts.map(part => part.replace(decorativePrefix,"")),
    forward:quoteAspectForms(from,label,to), reverse:quoteAspectForms(to,label,from)};
}

export function repeatedPairLayout(entry) {
  const pair = activePairClauses(entry);
  return pair && pair.parts.every(p => pair.forward.includes(p) || pair.reverse.includes(p))
    ? pair.forward : undefined;
}

// An old normalized row can conceal which literal clause the provider cited.
// Only a sentence with BOTH mirrored whole-clause shapes and extra material
// needs this additional cache check. This is not a general SVO parser.
export function mixedMirrorLayout(entry) {
  const pair = activePairClauses(entry);
  return Boolean(pair && pair.parts.some(p => pair.forward.includes(p)) &&
    pair.parts.some(p => pair.reverse.includes(p)) &&
    pair.parts.some(p => !pair.forward.includes(p) && !pair.reverse.includes(p)));
}

/** A literal model quote can select one particular clause even though the stored
 * evidence must cover its sentence. Anchor before widening, but only for complete
 * active clauses; do not infer an actor from a substring, or resolve explicit
 * or multi-valued roles on the model's behalf. */
export function quotedPair(entry, expanded, text, mixedOnly = false) {
  if (entry.itemText === expanded.itemText) return;
  const {roles} = entry;
  if (roles && (Object.keys(roles).length !== 2 || roles.subject?.length !== 1 || roles.object?.length !== 1)) return;
  const from = roles ? roles.subject[0] : entry.subject, to = roles ? roles.object[0] : entry.object;
  if (typeof from !== "string" || typeof to !== "string") return;
  const forward = !mixedOnly && repeatedPairLayout(expanded);
  const mixed = !forward && mixedMirrorLayout(expanded);
  if (!forward && !mixed) return;
  const start = positions(text, entry.itemText)[entry.occurrence];
  const base = positions(text, expanded.itemText)[expanded.occurrence];
  const decorative = entry.itemText.match(decorativePrefix)?.[0] ?? "";
  const body = entry.itemText.slice(decorative.length).replace(/[，,；;。！？!?]$/u,"");
  const lexicalStart = start + Array.from(decorative).length, size = Array.from(body).length;
  const offset = lexicalStart - base, chars = Array.from(expanded.itemText);
  // The original quote may include a leading decoration and/or its right
  // delimiter. It must include exactly the lexical clause, not a predicate
  // fragment that happens to lie beside a compatible actor somewhere else.
  const left = chars.slice(0,offset).join("").split(/[，,；;]/u).at(-1);
  const whole = Number.isSafeInteger(offset) && offset >= 0 &&
    left.replace(decorativePrefix,"") === "" &&
    (offset+size === chars.length || /[，,；;。！？!?]/u.test(chars[offset+size] ?? ""));
  if (mixed) {
    // The cited complete clause says B→A. Do not silently substitute A→B
    // from another clause. Never use this check to create a positive claim.
    requireValue(!whole || !quoteAspectForms(to, entry.label, from).includes(body) ||
      quoteAspectForms(from, entry.label, to).includes(body), "conflictingQuoteRoles");
    return;
  }
  requireValue(whole && forward.includes(body), "ambiguousRole");
  const ref = (word, point) => {
    const index = positions(text,word).indexOf(point);
    requireValue(index >= 0, "invalidRoleOccurrence");
    return {itemText:word,occurrences:[index]};
  };
  const subject = ref(from,lexicalStart), object = ref(to,lexicalStart+size-Array.from(to).length);
  return roles ? {...expanded,roles:{subject:[subject],object:[object]}} : {...expanded,subject,object};
}

/** Contextual evidence is expanded to its original sentence, without synthesizing or changing any text. */
export function sentenceEvidence(raw, text) {
  const chars = Array.from(text);
  return raw.map((item) => {
    const starts = positions(text, item.itemText),
      occurrence = item.occurrence ?? 0;
    requireValue(
      Number.isInteger(occurrence) &&
        occurrence >= 0 &&
        occurrence < starts.length,
      "invalidOccurrence",
    );
    let start = starts[occurrence],
      end = start + Array.from(item.itemText).length;
    const isCloser = (ch) => /[”’」』]/u.test(ch);
    const isSentenceEnd = (index) => {
      let i = index;
      while (i >= 0 && isCloser(chars[i])) i--;
      return i >= 0 && /[。！？!?\n\r]/u.test(chars[i]);
    };
    while (start > 0 && !isSentenceEnd(start - 1)) start--;
    while (end < chars.length && !isSentenceEnd(end - 1)) end++;
    while (end < chars.length && isCloser(chars[end])) end++;
    const itemText = chars.slice(start, end).join("");
    return {
      ...item,
      itemText,
      occurrence: positions(text, itemText).indexOf(start),
    };
  });
}

/** One forward pass retaining both exact source text and Unicode code-point coordinates. */
export function sourceSentenceRanges(text, boundaries = /[。！？!?\r\n]+[”’」』]*/gu, keepBoundary = () => true) {
  const result = [];
  let from = 0, cp = 0;
  const append = end => {
    const piece = text.slice(from,end), tail = piece.trimStart(), itemText = tail.trimEnd();
    if (itemText) {
      const start = cp + Array.from(piece.slice(0,piece.length - tail.length)).length;
      result.push({itemText,start,end:start+Array.from(itemText).length});
    }
    cp += Array.from(piece).length;
    from = end;
  };
  for (const match of text.matchAll(boundaries)) {
    if (keepBoundary(match.index)) append(match.index + match[0].length);
  }
  append(text.length);
  return result;
}

/** Occurrences include matches inside longer sentences, not just equal sentence rows. */
export function sourceSentences(text, boundaries, keepBoundary) {
  const starts = new Map();
  return sourceSentenceRanges(text,boundaries,keepBoundary).map(({itemText,start}) => {
    if (!starts.has(itemText)) starts.set(itemText,positions(text,itemText));
    return {itemText,occurrence:starts.get(itemText).indexOf(start)};
  });
}

/** Decimal-grouped quantities and HH:mm values are atomic within the
 * semantic view. Ordinary commas, headings and sentence IDs are unchanged. */
export function semanticSource(text) {
  const protectedPunctuation = new Set();
  const numeric = [];
  const forms = [
    /(?<![0-9.,，])[0-9]{1,3}(?:[,，][0-9]{3})+(?:[.．][0-9]+)?(?![0-9]|[,，][0-9])/gu,
    /(?<![0-9])(?<![0-9][:：])(?:[01]?[0-9]|2[0-3])[:：][0-5][0-9](?![0-9:：])/gu,
  ];
  for (const form of forms) for (const match of text.matchAll(form)) {
    for (const p of match[0].matchAll(/[，,：:]/gu)) protectedPunctuation.add(match.index + p.index);
    const start = Array.from(text.slice(0, match.index)).length;
    numeric.push({ start, end: start + Array.from(match[0]).length });
  }
  const boundaries = () => /[，,；;：:。！？!?\r\n]+[”’」』]*/gu;
  const segments = sourceSentences(text, boundaries(), index => !protectedPunctuation.has(index));
  return { numeric, segments, legacy: () => sourceSentences(text, boundaries()) };
}

/** Older literal rows may split a number. Merge only contiguous rows
 * with identical labels; conflicting evidence never gets a guessed label. */
export function preserveSemanticNumbers(items, numeric, text) {
  if (!numeric.length) return items;
  let changed = false, chars;
  const out = [];
  for (const item of items) {
    const left = out.at(-1);
    if (left?.spans.length === 1 && item.spans.length === 1) {
      const start = left.spans[0].start, cut = left.spans[0].end, end = item.spans[0].end;
      if (cut === item.spans[0].start && numeric.some(n => n.start < cut && cut < n.end)) {
        requireValue(left.label === item.label, "splitNumericEvidence", "同一数字两侧的语义标签冲突。");
        chars ??= Array.from(text);
        const itemText = chars.slice(start, end).join("");
        out[out.length-1] = { ...left, itemText, spans: [{ start, end, surfaceText: itemText }] };
        changed = true;
        continue;
      }
    }
    out.push(item);
  }
  const spans = out.flatMap(item => item.spans);
  for (const { start, end } of numeric)
    requireValue(spans.some(span => span.start <= start && span.end >= end), "splitNumericEvidence",
      "语义片段不能拆开完整的数字金额或时刻。");
  return changed ? out : items;
}
