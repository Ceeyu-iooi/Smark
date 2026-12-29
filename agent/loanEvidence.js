import { isYuanAmount } from "./moneyEvidence.js";

// Judicial borrowing records often contain several actors, dates and
// transactions inside a single sentence. Restrict each proof to a literal
// transaction, with its own attribution. Internal indexes here are UTF-16.
const attribution = /(?:本院|法院)(?:经审理)?(?:认定|(?:予以|已予|依法|可以(?=确认(?:以下|下列)(?:案件)?事实[：:]))?确认)(?:以下|如下|下列)?(?:案件|本案|的)?(?:事实)?(?:如下)?[：:，,]|(?:本院|法院)?(?:经审理)?查明[：:，,]|事实[和与及]理由[：:]|原告[^，。；：:]{0,12}诉称[：:，,]|被告[^，。；：:]{0,12}辩称[：:，,]|本院认为|判决如下|裁定如下|本院判决|本院裁定/gu;
const unsafe = /未|不|否认|没有|如果|假如|若|是否|可能|拟|计划|请求|判令|应当|要求|约定|主张|辩称|诉称|据称|声称|希望|承诺|质疑|能否|欲|须|需向|应向|将向|拒绝|例句|假设|[“”「」"？?]/u;
const day = /\d{4}年\d{1,2}月\d{1,2}日/u;

export function loanEvidence(text, {people, introductions}) {
  if (!/借款|借条|出借|借给/u.test(text) || !/诉讼请求|事实[与和及]理由|认定.{0,6}如下|原告.{0,8}诉称/u.test(text)) return [];
  const byStart = new Map(people.map(p => [p.index, p]));
  const plaintiffs = new Set(introductions.filter(r => r.role.word === "原告").map(r => r.actor.word));
  for (const r of introductions) if (r.role.word === "被告") plaintiffs.delete(r.actor.word);
  function actor(start) {
    const role = /^(?:[两二]?被告|原告)/u.exec(text.slice(start, start + 3))?.[0];
    const named = byStart.get(start + (role?.length ?? 0));
    const first = named ?? (role && { word: role, index: start });
    if (!first) return;
    let end = first.index + first.word.length;
    const subjects = [first];
    if (text[end] === "、") {
      const second = byStart.get(end + 1);
      if (!second || second.word === first.word) return;
      subjects.push(second);
      end = second.index + second.word.length;
    }
    return { subjects, end };
  }
  const result = [];
  const cues = text.matchAll(attribution);
  let next = cues.next().value, cue, speaker;
  for (const sentence of text.matchAll(/[^。；;！？!?\r\n]+/gu)) {
    const end = sentence.index + sentence[0].length;
    while (next && next.index < end) {
      cue = next;
      // A generic reasons heading is not a change of speaker.
      if (/辩称/u.test(cue[0])) speaker = "被告抗辩";
      else if (/诉称/u.test(cue[0])) speaker = "原告主张";
      else if (!/理由/u.test(cue[0])) speaker = null;
      next = cues.next().value;
    }
    if (!cue || !/查明|认定|确认.*事实|理由|诉称|辩称/u.test(cue[0])) continue;
    if (/否认|未曾|并未|没有|并非|不是|假如|如果/u.test(cue[0]) ||
        /(?:未|无从|不能|无法|假设|如果|否认|[“「"])[^。；;！？!?\r\n”」]*$/u.test(
          text.slice(Math.max(0,cue.index-12),cue.index))) continue;
    const stage = speaker ?? (/查明/u.test(cue[0]) ? "法院查明" :
      /认定|确认/u.test(cue[0]) ? "法院认定" : "原告主张");
    if (!speaker && /理由/u.test(cue[0])) {
      const before = text.slice(Math.max(0,cue.index-600),cue.index);
      if (!/原告[^。；]{0,32}(?:诉讼请求|诉请|起诉)/u.test(before) &&
          ![...plaintiffs].some(name => before.includes(name + "向本院提出诉讼请求"))) continue;
    }
    const start = cue.index + cue[0].length;
    // Only the first sentence after a heading, or a new dated entry
    // immediately following it. Do not carry an attribution across speakers.
    if (sentence.index - start > 1200) continue;
    const prefix = text.slice(start, sentence.index);
    if (prefix && (!/^(?:(?:后|另|于是)?\d{4}年|同日|当日|后原告)/u.test(sentence[0]) ||
        prefix.split(/[。；;]/u).length > 3 || /辩称|诉称|认为|证据|提交|请求|否认|假如|如果|[“"]/u.test(prefix.replace(/“[^“”]*”/gu,"")))) continue;
    const base = Math.max(start, sentence.index);
    const body = text.slice(base, end);
    if (/如果|假如|若|假设|否认|是否|尚无证据|不能认定|[“「"]/u.test(body.split(/[，,]/u, 1)[0])) continue;
    const disputed = /如果|假如|若|假设|是否|否认|无法确认|不予认定|没有证据|尚无证据|要求|请求|希望|计划|[“「"]/u.exec(body);
    let date;
    for (const part of body.matchAll(/(?:[^，,]|(?<=\d)[，,](?=\d)|(?<=为由|资金困难|资金紧张|资金短缺)[，,](?=(?:于\d{4}年\d{1,2}月\d{1,2}日)?向))+/gu)) {
      const index = base + part.index, word = part[0];
      const preceding = date;
      date = null;
      if (day.exec(word)?.[0] === word) { date = {word, index}; continue; }
      if (disputed && disputed.index < part.index) break;
      if (unsafe.test(word)) continue;
      const lead = /^(?:后|另|于是)?(?:\d{4}年\d{1,2}月\d{1,2}日(?:、\d{1,2}日)?)?(?:两次)?/u.exec(word)[0];
      const from = actor(index + lead.length);
      if (!from) continue;
      const link = /^(?:先后|再次|曾|已|(?:因|以)[^，,。]{1,12}(?:(?:为由|资金困难|资金紧张|资金短缺)[，,]?|需要))?(?:于\d{4}年\d{1,2}月\d{1,2}日)?(?:通过(?:银行|现金|转账|银行转账)方式)?(向|借给了?|通过转账[付转]给|支付给)/u.exec(text.slice(from.end,index+word.length));
      if (!link) continue;
      const to = actor(from.end + link[0].length);
      // A total paid to several people is a single event. Never apportion
      // the sum, or create a Cartesian product of two groups.
      if (!to || (from.subjects.length > 1 && to.subjects.length > 1) ||
          from.subjects.some(s => to.subjects.some(t => s.word === t.word))) continue;
      const rest = text.slice(to.end,index+word.length);
      const verb = link[1] === "向" ? /^(借款|借取款项|出借|转账|支付|出具(?:了)?(?:一份|一张)?(?:《借条》|借条))/u.exec(rest)?.[0] : "";
      if (verb === undefined) continue;
      const action = link[1].startsWith("借给") ? "出借" : link[1] === "支付给" ? "支付" : link[1] !== "向" ? "转账" :
        verb.startsWith("出具") ? "出具借条" : verb === "借取款项" ? "借款" : verb;
      if (to.subjects.length > 1 && !["支付","转账"].includes(action)) continue;
      const tail = rest.slice(verb.length).replace(/^(?:共计|合计|合共|现金)/u, "");
      const value = tail.replace(/(?:人民币|整|钱)$/u,"");
      const amount = isYuanAmount(value) ? value : undefined;
      if (action === "出具借条" ? !/^(?:一份|一张|一纸|一枚|为证|为凭)?$/u.test(tail) :
          !amount && !(action === "借款" && !tail)) continue;
      const point = day.exec(word);
      const time = point && !/、\d+日/u.test(word) ? {word:point[0],index:index+point.index} : !point ? preceding : null;
      const at = time?.index < index ? time.index : index;
      result.push({ stage, action, evidence: {word:text.slice(at,index+word.length),index:at},
        subjects:from.subjects, objects:to.subjects, time,
        amount:amount && {word:amount,index:index+word.length-tail.length} });
    }
  }
  return result;
}
