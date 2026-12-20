import { convertItems, positions, requireValue } from "./contract.js";
import { assertionSignature, convertAssertions } from "./assertionEvidence.js";
import { collectParties, validPartyEntity } from "./judgmentParties.js";
import { quotedSource } from "./judgmentSources.js";
import { timeEvidence } from "./timeEvidence.js";
import { loanEvidence } from "./loanEvidence.js";
import { isYuanAmount, moneyEvidence } from "./moneyEvidence.js";

const title = /(?:^|[\r\n]|人民法院)[\p{S}\s]*(?:民\s*事|刑\s*事|行\s*政|执\s*行)\s*(?:判\s*决|裁\s*定|调\s*解)\s*书(?=\s|$|[：:（(。]|原告|被告|上诉人|公诉机关)/u;
const findings = /^(?:(?:本院|法院)(?:经审理|经审查|另|审理)?查明|经(?:审理|审查)查明)/u;
const reasoning = /^(?:(?:本院|法院)(?:经审理|经审查|依法)?(?:认为|认定))/u;
const judgment = /^(?:本院(?:依法)?)?(?:判决|裁定)如下|^本院(?:依法)?(?:判决|裁定)(?=[:：]|驳回|准许|维持|撤销|不予)/u;
const procedure = /^(?:[\p{Script=Han}0-9×]{0,32})(?:申请撤诉|申请撤回起诉|未到庭|未出庭|拒不到庭|缺席审理|立案受理|开庭审理)/u;
const listNumber = /^(?:[（(][一二三四五六七八九十0-9]+[）)]|[一二三四五六七八九十0-9]+[、.．])\s*/u;
const judicialLabel = /^(?:原告主张|被告抗辩|公诉指控|辩护意见|上诉请求|举证材料|法院查明|法院认定|裁判结果|诉讼程序)·/u;
const claimAction = /(?:借款|借入|借给|出借|借得|归还|还款|偿还|清偿|给付|支付|返还|赔偿|收取|收受|收到|收款|签订|转账|汇款|交付|担保|盗窃|骗取|窃取|受理|立案|开庭|撤销|改判|驳回|维持|撤诉|准许|无罪|判处|承认)/u;

function marker(text) {
  for (const [pattern, label] of [[findings, "法院查明"], [reasoning, "法院认定"], [judgment, "裁判结果"]]) {
    const match = pattern.exec(text);
    if (match) return { label, length: match[0].length };
  }
  const speech = quotedSource(text);
  if (speech) return speech;
  if (procedure.test(text)) return { label: "诉讼程序", length: 0 };
}

function sections(text, supplement, partyStarts = new Set()) {
  const result = [];
  let heading;
  // 保留日期后面的逗号。同句如果出现新的引述来源，或并列的上诉判项，
  // 单独取证，不能让后一项套用前一项的时间、主语或原告的说法。
  for (const match of text.matchAll(/[^。；;！!?？\r\n]+[。；;！!?？]?/gu)) {
    const sentence = match[0].trim();
    const start = match.index + match[0].indexOf(sentence);
    if (!sentence) continue;
    const number = listNumber.exec(sentence)?.[0] || "";
    const cue = marker(sentence.slice(number.length));
    let stage = cue?.label ?? (heading && (number || heading.first) ? heading.label : null);
    let body = number.length + (cue?.length || 0);
    const content = sentence.slice(body).replace(/^[\s：:，,]+/u, "");
    if (cue && !content) {
      heading = { label: cue.label, first: true };
      continue;
    }
    if (heading && !cue && stage) heading.first = false;
    else heading = null;
    if (cue && number === "" && /^[：:]\s*[一二三四五六七八九十0-9]+[、.．]/u.test(sentence.slice(body)))
      heading = { label: stage, first: false };
    let offset = 0;
    const emit = end => {
      if (stage && end > offset) result.push({
        word: sentence.slice(offset, end), index: start + offset, stage, body: start + body,
      });
    };
    for (const comma of sentence.matchAll(/[，,]\s*/gu)) {
      const at = comma.index + comma[0].length;
      const tail = sentence.slice(at);
      const next = marker(tail);
      const verdict = stage === "裁判结果" && /^(?:维持|驳回|撤销|发回重审|改判)/u.test(tail);
      // “已借款，尚未偿还”是两条不同的记载，不能把否定词作用到借款上。
      const nextAction = /^(?:但|且|至今|后又|随后|其后|同日|次日|尚未|并未|未曾|未|仍未|没有)/u.test(tail) &&
        claimAction.test(tail.split(/[，,]/u, 1)[0]);
      // A second explicit role starts a new action. Keep its date and
      // amount separate from the previous action and keep the attribution.
      const prior = sentence.slice(body, comma.index);
      const conditional = /如果|假如|一旦|若|假设|倘|可能|是否/u.test(prior);
      const nextParty = supplement && stage && !/否认|没有|未|不予/u.test(prior) &&
        (/^(?:原告|被告|申请人|被申请人)/u.test(tail) || partyStarts.has(start + at)) &&
        claimAction.test(tail.split(/[，,]/u, 1)[0]);
      const separate = !conditional && (verdict || nextAction || nextParty) && claimAction.test(prior);
      if (!next && !separate) continue;
      emit(comma.index);
      offset = at;
      stage = next?.label ?? stage;
      body = at + (next?.length || 0);
    }
    emit(sentence.length);
  }
  return result;
}

// Only explicit, locally attributed actions. Negation and non-recognition take
// precedence over any literal positive predicate embedded in the same phrase.
function actionFor(text) {
  if (/如果|假如|若|如未|如不|一旦|倘若|假设|可能|不能排除|是否|能否|反问/u.test(text)) return;
  if (/证据不足|证据不充分|不足以(?:认定|证明)|不能(?:据此)?(?:认定|证明)|无法(?:认定|证明)|不能确定|未能证明|证据缺乏/u.test(text)) return "证据不足";
  const negative = /不予采信|不予认定|不予支持|不予准许|不构成|不成立|不予受理|并非|否认|无需|无须|不应当?|不负|不承担|不必/u.exec(text);
  if (negative) return negative[0];
  if (/未到庭|未出庭|拒不到庭/u.test(text)) return "未到庭";
  if (/不准许|不准予|不准撤诉/u.test(text)) return "不准撤诉";
  if (/(?:准许|准予)[^，,。；;]{0,32}(?:撤诉|撤回起诉)/u.test(text)) return "准许撤诉";
  if (/申请(?:撤诉|撤回起诉)/u.test(text)) return "申请撤诉";
  if (/发回重审/u.test(text)) return "发回重审";
  const hit = claimAction.exec(text);
  if (!hit || /^(?:借款合同|借款协议|借款纠纷|支付凭证|付款凭证)/u.test(text.slice(hit.index))) return;
  const action = hit[0];
  if (/未(?!成年|来)|没有|不曾|拒不/u.test(text.slice(0, hit.index))) return "未" + action;
  if (/未(?!成年|来)|没有|不曾|拒不/u.test(text.slice(hit.index))) return;
  if (/不(?:予|会|曾|被|能|得|行|是|认可|存在|支付|予以)/u.test(text)) return;
  if (action === "借入" || action === "借得") return "借款";
  if (action === "借给") return "出借";
  return action;
}

const endOf = mention => mention.index + mention.word.length;
const within = (value, region) => region.index <= value.index && endOf(value) <= endOf(region);

// A 向/从 B 借款 => borrower → lender. A 借给 B => lender → borrower.
// A listed before B, or two parties to the same case, is not itself an edge.
function participants(text, piece, people, action) {
  const actors = people.filter(value => piece.body <= value.index && within(value, piece));
  if (!actors.length || actors.length > 2) return {};
  const [first, second] = actors;
  if (!claimAction.test(action) && !["未到庭", "申请撤诉", "准许撤诉"].includes(action)) return {};
  if (!second) {
    if (/驳回|维持|准许撤诉|撤销|不准撤诉/u.test(action)) return { object: first };
    if (claimAction.test(text.slice(piece.body, first.index))) return {};
    return { subject: first };
  }
  if (first.word === second.word || /^(?:未|不|否认|无)/u.test(action)) return {};
  const middle = text.slice(endOf(first), second.index)
    .replace(/(?:原告|被告人?|被害人|上诉人|被上诉人)$/u, "").trim();
  const after = text.slice(endOf(second), endOf(piece)).trim();
  if (claimAction.test(text.slice(piece.body, first.index))) return {};
  const directed = /^(?:于[0-9年月日]+)?(?:曾|已|已经|应|应当|须|应于本判决生效之日起[一二三四五六七八九十]+日内)?(?:向|从|给)$/u.test(middle) &&
    /^(?:借款|借入|借得|收取|支付|偿还|给付|转账|汇款|返还|归还|赔偿|出借|交付)/u.test(after) &&
    actionFor(after) === action;
  const direct = /^(?:已|曾|应|须)?(?:借给|出借给|归还|偿还|给付|赔偿|支付|返还|窃取|盗窃|骗取|交付)了?$/u.test(middle) &&
    actionFor(middle) === action;
  return directed || direct ? { subject: first, object: second } : {};
}

function indexText(text) {
  const units = [0], occurrences = new Map();
  for (const char of text) units.push(units.at(-1) + char.length);
  const raw = ({ word, index }) => {
    if (!occurrences.has(word)) occurrences.set(word, positions(text, word).map(point => units[point]));
    const occurrence = occurrences.get(word).indexOf(index);
    requireValue(occurrence >= 0, "sourceMismatch");
    return { itemText: word, occurrence };
  };
  const ref = mention => {
    const { itemText, occurrence } = raw(mention);
    return { itemText, occurrences: [occurrence] };
  };
  return { raw, ref, units };
}

// Bare role words remain literal mentions ("被告" is never resolved to a
// guessed name). Both endpoints must surround the very same predicate.
// This supplements the named-party recognizer for local and hybrid extraction.
function localEndpoints(text, piece, people, action) {
  const body = text.slice(piece.body, endOf(piece));
  const predicate = action.replace(/^未/u, "");
  if (!/^(?:借款|出借|支付|偿还|归还|给付|赔偿|返还|转账|汇款|交付)$/u.test(predicate) ||
      /[“”"「」？?]|否认|拒绝|不予|假设|拟|计划|要求|请求|责令|主张|辩称/u.test(body)) return;
  const byStart = new Map(people.filter(p => within(p, piece)).map(p => [p.index, p]));
  const actor = start => {
    const word = /^(?:原告|被告|申请人|被申请人)/u.exec(text.slice(start,start+4))?.[0];
    if (!word) {
      const named = byStart.get(start);
      return named && { mention: named, end: endOf(named) };
    }
    const mention = byStart.get(start + word.length);
    return { mention: mention ?? { word, index: start }, role: word, end: mention ? endOf(mention) : start + word.length };
  };
  const matches = [];
  for (const clause of body.matchAll(/(?:[^，,；;。！？\r\n]|(?<=\d)[，,](?=\d))+/gu)) {
    const base = piece.body + clause.index, end = base + clause[0].length;
    const lead = /^[：:\s]*(?:随后|同日|次日|后又)?(?:因[^，,。]{1,16}需要)?(?:(?:\d{4}年)?\d{1,2}月\d{1,2}日)?/u.exec(clause[0])[0];
    const a = actor(base + lead.length);
    if (!a) continue;
    const link = /^(?:于\d{4}年\d{1,2}月\d{1,2}日)?(?:已经|已|曾|应当|应|须|尚未|并未|未曾|未|没有)?(?:(向|从|给)|(借给|出借给|支付给?|偿还给?|归还给?|给付|赔偿|返还给?|交付给?)了?)/u.exec(text.slice(a.end, end));
    if (!link || /未|没有/u.test(link[0]) !== action.startsWith("未")) continue;
    if (/应|须/u.test(link[0]) && piece.stage !== "裁判结果") continue;
    const b = actor(a.end + link[0].length);
    if (!b || (a.role && a.role === b.role) || a.mention.word === b.mention.word) continue;
    let rest = text.slice(b.end,end);
    if (link[1]) {
      const verb = /^(借款|借入|借得|出借|支付|偿还|归还|给付|赔偿|返还|转账|汇款|交付)了?/u.exec(rest);
      if (!verb || actionFor(verb[1]) !== predicate ||
          (link[1] === "从" && predicate !== "借款") || (link[1] === "给" && predicate === "借款")) continue;
      rest = rest.slice(verb[0].length);
    } else if (actionFor(link[2]) !== predicate) continue;
    const amount = rest.replace(/^(?:本金|借款本金|借款|货款|欠款|利息|款项|现金|款)?(?:合计|共计|共|计)?/u, "").replace(/整$/u, "");
    if (!isYuanAmount(amount) &&
        !/^(?:人民币)?[一二三四五六七八九十百千万亿两][零一二三四五六七八九十百千万亿两]{0,20}元$/u.test(amount)) continue;
    matches.push({ subject: a.mention, object: b.mention,
      amount: { word: amount, index: end - amount.length - Number(rest.endsWith("整")) } });
  }
  return matches.length === 1 ? matches[0] : undefined;
}

// The reporting party in “原告诉称，被告向原告借款…” is not the
// transaction endpoint. Only resolve literal, repeated role words when
// a single attributed clause with an amount proves both coordinates.
export function transactionActors(entry, subject, object, text) {
  if (typeof subject !== "string" || typeof object !== "string" ||
      ![subject, object].every(word => /^(?:原告|被告|申请人|被申请人)$/u.test(word)) ||
      subject === object) return;
  const evidence = entry.itemText;
  if (positions(evidence, subject).length < 2 && positions(evidence, object).length < 2) return;
  const start = positions(text, evidence)[entry.occurrence ?? 0];
  if (!Number.isInteger(start)) return;
  const label = entry.label.replace(judicialLabel, "");
  const matches = [];
  for (const piece of sections(evidence, true)) {
    if (actionFor(evidence.slice(piece.body, endOf(piece))) !== label) continue;
    const pair = localEndpoints(evidence, piece, [], label);
    if (pair) matches.push(pair);
  }
  if (matches.length !== 1) return;
  const pair = matches[0];
  requireValue(pair.subject.word !== object || pair.object.word !== subject, "conflictingSentenceAction");
  if (pair.subject.word !== subject || pair.object.word !== object) return;
  return [pair.subject, pair.object].map(({ word, index }) => {
    const occurrence = positions(text, word).indexOf(start + Array.from(evidence.slice(0, index)).length);
    requireValue(occurrence >= 0, "sourceMismatch");
    return { itemText: word, occurrences: [occurrence] };
  });
}

// A filing is a procedural event, not proof of the requested transaction.
// Match a previously introduced plaintiff at this exact sentence start.
// Cite only the filing clause, never a date or amount from the relief.
function filingEvidence(text, parties) {
  const filings = [];
  const plaintiffs = new Set(parties.introductions.filter(r => r.role.word === "原告").map(r => r.actor.word));
  const defendants = new Set(parties.introductions.filter(r => r.role.word === "被告").map(r => r.actor.word));
  if (!plaintiffs.size || !defendants.size) return filings;
  for (const person of parties.people) {
    if (!plaintiffs.has(person.word) || defendants.has(person.word)) continue;
    const end = endOf(person);
    if (!/^向本院提出诉讼请求(?:如下)?[：:]/u.test(text.slice(end,end+12))) continue;
    const start = text.slice(Math.max(0,person.index-2),person.index) === "原告" ? person.index-2 : person.index;
    if (start && !/[。\r\n]/u.test(text[start-1])) continue;
    const context = text.slice(0,start);
    if (context.lastIndexOf("“") > context.lastIndexOf("”") ||
        context.lastIndexOf("「") > context.lastIndexOf("」") || context.split('"').length % 2 === 0) continue;
    filings.push({ subject:person, object:{ word:"本院", index:end+1 },
      evidence:{ word:text.slice(start,end+"向本院提出诉讼请求".length), index:start } });
  }
  return filings;
}

// Non-response is a procedural observation, never admission or payment.
// Restrict the entire subject list to previously identified defendants.
function unansweredDefenses(text, parties, {raw,ref}) {
  const rows = [];
  const defendants = new Set(parties.introductions.filter(r=>r.role.word==="被告").map(r=>r.actor.word));
  for (const r of parties.introductions) if (r.role.word!=="被告") defendants.delete(r.actor.word);
  if (!defendants.size) return rows;
  const names = new Map(parties.people.filter(p=>defendants.has(p.word)).map(p=>[p.index,p]));
  for (const m of text.matchAll(/(?:^|(?<=[。；;\r\n]))([^。；;！？!?\r\n]{1,80}?)(?:均)?(未(?:作出?|提交|提供)(?:书面)?答辩(?:意见|状)?(?:及证据)?)[。；;]?(?=$|(?<=[。；;])|[\r\n])/gu)) {
    const prefix = text.slice(0,m.index);
    if (prefix.lastIndexOf("“")>prefix.lastIndexOf("”") || prefix.lastIndexOf("「")>prefix.lastIndexOf("」") ||
        prefix.split('"').length%2===0) continue;
    const subjects = [];
    let at=m.index;
    const end=at+m[1].length;
    while (at<end) {
      if (text.startsWith("被告",at)) at+=2;
      const person=names.get(at);
      if (!person || subjects.some(p=>p.word===person.word)) break;
      subjects.push(person);
      at=endOf(person);
      if (at===end || !/[、与和及]/u.test(text[at]) || at+1>=end) break;
      at++;
    }
    if (at===end && subjects.length && endOf(subjects.at(-1))===end)
      rows.push({...raw({word:m[0],index:m.index}),label:m[2],roles:{subject:subjects.map(ref)}});
  }
  return rows;
}

function domainRows(text, pieces, parties, index, local, filings) {
  const { raw, ref, units } = index;
  const ner = parties.names.map(name => ({ ...raw(name), label: name.label }));
  const relations = parties.introductions.map(({ actor, role, evidence }) => ({
    ...raw(evidence), label: "诉讼身份", subject: ref(actor), object: ref(role),
  }));
  const events = local ? unansweredDefenses(text,parties,index) : [];
  for (const {subject,object,evidence} of filings) {
    const row = {...raw(evidence), label:"诉讼程序·提出诉讼请求"};
    relations.push({...row, subject:ref(subject), object:ref(object)});
    events.push({...row, roles:{subject:[ref(subject)],object:[ref(object)]}});
  }
  const times = timeEvidence(text).map(({ start, word }) => ({ word, index: units[start] }));
  const amounts = moneyEvidence(text, { judgment: true }).map(({ start, word }) => ({ word, index: units[start] }));
  const loans = loanEvidence(text, parties);
  // A numbered party can be directly adjacent to an amount. Use the
  // transaction boundary for both layers, never the suffix of the name.
  const anchored = loans.flatMap(row => row.amount ? [row.amount] : []);
  for (const amount of amounts) {
    if (!anchored.some(other => other.index < endOf(amount) && endOf(other) > amount.index))
      ner.push({...raw(amount), label:"MONEY"});
  }
  for (const amount of anchored) ner.push({...raw(amount), label:"MONEY"});
  for (const {stage, action, evidence, subjects, objects, time, amount} of loans) {
    const row = {...raw(evidence), label: stage + "·" + action};
    const roles = {subject: subjects.map(ref), object: objects.map(ref)};
    if (time) roles.time = [ref(time)];
    if (amount) roles.object.push(ref(amount));
    events.push({...row, roles});
    for (const subject of subjects) for (const object of objects)
      relations.push({...row, subject:ref(subject), object:ref(object)});
  }
  for (const piece of pieces) {
    if (loans.some(({evidence}) => evidence.index < endOf(piece) && endOf(evidence) > piece.index)) continue;
    if (/诉讼请求.{0,16}(?:提交|提供|举证|借条|转账凭证)|(?:未|没有)约定借款/u.test(piece.word) &&
        !/(?:实际|已经)(?:出借|借款|转账)/u.test(piece.word)) continue;
    const body = text.slice(piece.body, endOf(piece));
    if (/^[：:，,\s]*(?:原告|被告)?(?:要求|请求|希望|拟|计划).{0,36}(?:借款|借入|借给|转账|汇款|出借)/u.test(body) &&
        !/判令|判决|偿还|归还|返还/u.test(body)) continue;
    const action = actionFor(body);
    if (!action) {
      // Attendance is an event with participants, not a directed edge.
      if (local && piece.stage === "法院查明" && /(?:均|一同)到(?:场|庭)[。；;]?$/u.test(piece.word)) {
        const people = parties.people.filter(p => within(p, piece) && p.index >= piece.body);
        const [a, b] = people;
        if (people.length === 2 && a.word !== b.word &&
            /^[，,：:\s]*$/u.test(text.slice(piece.body, a.index)) &&
            /^[和与、]$/u.test(text.slice(endOf(a), b.index)) &&
            /^(?:均|一同)到(?:场|庭)[。；;]?$/u.test(text.slice(endOf(b), endOf(piece)))) {
          const actionName = piece.word.includes("到庭") ? "到庭" : "到场";
          events.push({ ...raw(piece), label: piece.stage + "·" + actionName, roles: { subject: people.map(ref) } });
        }
      }
      continue;
    }
    const { subject, object, amount } = (local && localEndpoints(text, piece, parties.people, action)) ||
      participants(text, piece, parties.people, action);
    const row = { ...raw(piece), label: piece.stage + "·" + action };
    const roles = {};
    if (subject) roles.subject = [ref(subject)];
    if (object) roles.object = [ref(object)];
    const dates = times.filter(t => within(t, piece));
    const money = amounts.filter(t => within(t, piece));
    // A recipient between verb and amount breaks the generic currency
    // context. Use the bounded transaction capture, never the next clause.
    if (amount && !money.some(m => m.index === amount.index && m.word === amount.word)) {
      money.push(amount);
      ner.push({ ...raw(amount), label: "MONEY" });
    }
    if (dates.length === 1) roles.time = dates.map(ref);
    if (money.length === 1) (roles.object ??= []).push(ref(money[0]));
    events.push({ ...row, roles });
    if (subject && object && !action.startsWith("未")) relations.push({ ...row, subject: ref(subject), object: ref(object) });
  }
  return { ner, relations, events, loans };
}

function sameSpan(a, b) {
  return a.spans.length === 1 && b.spans.length === 1 && a.spans[0].start === b.spans[0].start && a.spans[0].end === b.spans[0].end;
}

function sameParty(ref, supplied) {
  if (sameSpan(ref,supplied)) return true;
  return supplied.spans.length === 1 && supplied.spans[0].end === ref.spans[0].end &&
    /^(?:原告|被告)/u.test(supplied.itemText) && supplied.itemText.slice(2) === ref.itemText;
}

function compatibleAssertion(item, checks, pieces, units) {
  const span = item.spans[0];
  const references = item.roles ? Object.values(item.roles).flat() : [item.subject, item.object];
  if (!references.every(ref => ref.spans.every(s => s.start >= span.start && s.end <= span.end))) return false;
  if (item.label === "诉讼身份")
    return !item.roles && checks.some(row => row.label === item.label &&
      sameSpan(row.subject, item.subject) && sameSpan(row.object, item.object));

  const start = units[span.start], end = units[span.end];
  const contexts = pieces.filter(piece => piece.index < end && endOf(piece) > start);
  const scoped = judicialLabel.exec(item.label)?.[0];
  if (scoped && (!contexts.length || contexts.some(piece => piece.stage + "·" !== scoped))) return false;
  const action = item.label.slice(scoped?.length || 0);
  if (!/^[\p{Script=Han}]{1,12}$/u.test(action) ||
      /风险|评分|高危|嫌疑度|倾向|概率|胜诉率|定罪|罪犯|有罪|认罪|共犯|犯罪事实|诈骗犯|已履行|已支付|已偿还/u.test(action)) return false;
  if (contexts.length && !scoped) return false;
  if (!scoped && /法院|查明|裁判|判决|诉讼身份|指控|承认|诈骗|判刑/u.test(action)) return false;
  if (scoped) {
    // A supplied party must occupy the correct end of this very assertion.
    // Matching names elsewhere in the document or a matching prefix alone
    // must not turn a role reversal, an accusation or a denial into a fact.
    const supported = checks.filter(row => row.label === item.label &&
      row.spans[0].start < span.end && row.spans[0].end > span.start);
    if (supported.length) return supported.some(row => {
      if (!item.roles) return sameSpan(row.subject, item.subject) && sameSpan(row.object, item.object);
      const region = row.spans[0];
      return references.every(ref => ref.spans.every(s => s.start >= region.start && s.end <= region.end)) &&
        ["subject", "object", "time"].every(key =>
          (item.roles[key] || []).every(value => row.roles[key]?.some(ref => sameSpan(ref, value))));
    });
    // For an action not covered by the narrow rule set, a verbatim mention
    // may support an event, never an unverified edge between people.
    if (!item.roles || claimAction.test(action) || item.roles.subject?.length || item.roles.object?.length ||
        !contexts.some(piece => actionFor(piece.word) === undefined &&
          !/不|未|否认|假如|如果|若|没有|可能/u.test(piece.word))) return false;
  }
  return item.itemText.includes(action);
}

// Normalize only a short action vocabulary and only against an independently
// verified predicate. A verdict alias never supplies a missing source stage.
function alignJudicialItem(item, checks, pieces, units) {
  const stage = judicialLabel.exec(item.label)?.[0];
  const action = item.label.slice(stage?.length ?? 0);
  let canonical = action;
  if (/^(借给|出借给)$/u.test(action)) canonical = "出借";
  else if (/^借(?:得|入)$/u.test(action)) canonical = "借款";
  else if (/^(?:支付|偿还|归还|返还|给付)(?:给|货款|借款|本金|利息|欠款)$/u.test(action))
    canonical = action.slice(0, 2);
  const ordered = /^(?:判令|应当?)(支付|偿还|返还|给付)$/u.exec(action);
  if (ordered) canonical = ordered[1];
  const candidates = checks.filter(row => row.label.endsWith("·" + canonical) &&
    (!stage || row.label.startsWith(stage)) &&
    (!ordered || row.label.startsWith("裁判结果·")) &&
    row.spans[0].start < item.spans[0].end && item.spans[0].start < row.spans[0].end);
  if (candidates.length !== 1) return;
  const [row] = candidates;
  const scoped = { ...item, label: row.label };
  // Some providers put the consideration under time. Only discard that
  // field when the exact span is already the verified monetary object.
  if (item.roles?.time?.length === 1 && isYuanAmount(item.roles.time[0].itemText) &&
      row.roles.object?.some(value => sameSpan(value, item.roles.time[0]))) {
    scoped.roles = { ...item.roles };
    delete scoped.roles.time;
  }
  if (!compatibleAssertion(scoped, candidates, pieces, units)) return;
  // Whole-sentence model evidence and a local subclause are one event.
  // All supplied actors, location and date have passed the subclause check.
  return { ...scoped, itemText: row.itemText, spans: row.spans };
}

export function judgmentReconciler(text, mode) {
  if (!/原告|被告|上诉|公诉|法院|本院|经审[查理]查明|判\s*决|裁\s*定|调\s*解/u.test(text)) return null;
  const parties = collectParties(text);
  const filings = mode === "model" ? [] : filingEvidence(text, parties);
  const pieces = sections(text, mode !== "model", new Set(parties.people.map(person => person.index)));
  const judicial = title.test(text) || pieces.some(s => s.stage === "裁判结果" ||
    s.stage === "法院查明" || s.stage === "法院认定" && /诉讼|上诉|起诉|被告|原告|公诉机关|法庭/u.test(text));
  if (!judicial && !filings.length && !pieces.some(s => ["原告主张", "被告抗辩", "公诉指控", "上诉请求"].includes(s.stage))) return null;
  if (!judicial && !parties.introductions.length) return null;

  const index = indexText(text);
  const rows = domainRows(text, pieces, parties, index, mode !== "model", filings);
  const loanStarts = new Set(rows.loans.map(({evidence}) => evidence.index));
  const converted = {};
  const acceptedRows = (task, items) => {
    const checks = converted[task] ??= convertAssertions(task, rows[task], text).items;
    return items.flatMap(item => {
      if (mode==="hybrid" && task==="events" && /^未.*答辩/u.test(item.label)) {
        const known=checks.find(r=>sameSpan(r,item) && r.label===item.label);
        if (known) return Object.entries(item.roles).every(([role,values]) =>
          role==="subject" && values.every(value=>known.roles.subject.some(ref=>sameParty(ref,value))))
          ? [known] : [];
      }
      // A model may cite an entire sentence spanning several identical
      // names. Accept a shorter proof only with precisely the same endpoints.
      const proof = checks.find(row => row.spans[0].start >= item.spans[0].start &&
        row.spans[0].end <= item.spans[0].end &&
        (row.label === item.label || row.label.endsWith("·" + item.label)) &&
        loanStarts.has(index.units[row.spans[0].start]) &&
        (item.roles ? item.roles.subject?.length && (mode === "hybrid" || item.roles.object?.length) &&
          Object.entries(item.roles).every(([role, values]) =>
            values.every(value => row.roles[role]?.some(ref => sameParty(ref, value)))) :
          sameParty(row.subject, item.subject) && sameParty(row.object, item.object)));
      if (proof) {
        // Keep the exact actor spans in hybrid mode, otherwise a title
        // echoed along with a name would create a duplicate edge.
        if (mode !== "model") return [proof];
        return [{...item, label:proof.label, itemText:proof.itemText, spans:proof.spans}];
      }
      if (rows.loans.some(({evidence}) => evidence.index < index.units[item.spans[0].end] &&
          endOf(evidence) > index.units[item.spans[0].start])) return [];
      if (mode === "hybrid" && claimAction.test(item.label)) {
        const aligned = alignJudicialItem(item, checks, pieces, index.units);
        if (aligned) return [aligned];
      }
      // A clause can omit a petition or a denial from its parent sentence.
      // Do not turn such a fragment into an unattributed payment.
      if (!judicialLabel.test(item.label) && rows.loans.length &&
          /借款|借给|借到|出借|支付|转账|偿还|还款|归还|返还|承担|负担|给付|交付|出具借条/u.test(item.label)) return [];
      return compatibleAssertion(item, checks, pieces, index.units) ? [item] : [];
    });
  };
  const reconcile = (task, items) => {
    const supplement = mode !== "model";
    if (task === "ner") {
      const verified = convertItems(task, rows.ner, text);
      const accepted = items.filter(item => validPartyEntity(item, verified, supplement));
      return [...accepted, ...(supplement ? verified : [])].sort((a, b) => a.spans[0].start - b.spans[0].start);
    }
    const accepted = acceptedRows(task, items);
    const checks = converted[task];
    requireValue(!items.length || accepted.length, "unsupportedJudgmentAssertion");
    if (!supplement) return accepted;
    const unique = new Map();
    for (const item of [...accepted, ...checks]) {
      const key = item.roles ? (judicialLabel.test(item.label) ? JSON.stringify([item.label, item.spans]) : assertionSignature(item))
        : JSON.stringify([item.label, item.subject.spans, item.object.spans]);
      const previous = unique.get(key);
      if (!previous) unique.set(key, item);
      // A sparse model event must not eclipse grounded dates, amounts or
      // actors at the very same position. Never borrow roles across evidence.
      else if (item.roles && judicialLabel.test(item.label))
        unique.set(key, { ...item, roles: { ...previous.roles, ...item.roles } });
    }
    return [...unique.values()].sort((a, b) => a.spans[0].start - b.spans[0].start);
  };
  reconcile.cacheable = (task, items) => acceptedRows(task, items).length === items.length;
  return reconcile;
}
