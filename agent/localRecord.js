import { collectParties } from "./judgmentParties.js";

// A document type alone cannot determine the intent or sentiment of a
// sentence. Require both a record context and a local linguistic anchor.
const parties = /(?:原告|被告|上诉人|申请人|公诉机关)/u;
const proceeding = /本院|法院|审理|诉讼|开庭|裁定|判决|诉称|辩称|诉请|诉状|起诉|指控|审判/u;
export const isCaseRecord = text => parties.test(text) && proceeding.test(text);

// Reported contact attempts are evidence of communication only. Quoted
// content cannot supply the participant, action or narrator's intention.
export function contactReport(text) {
  if (text.length>420 || /[?？!！]|假如|如果|请求|希望|计划|威胁|建议|命令|(?<!的)承诺|例句|要求|应当|可能|也许|声称|请问/u.test(text)) return false;
  const view=text.replace(/“[^“”\r\n。！？]{1,90}”|「[^「」\r\n。！？]{1,90}」/gu,"□");
  return !blocked.test(view) && parties.test(view) &&
    /(?:未能|未曾|没有|不再|拒绝|未|不)(?:接听|接收|接|回复|回拨)(?:其|对方|原告|被告)?的?(?:电话|来电|短信|消息)|(?:拨打|回拨).{0,18}(?:电话|号码).{0,10}(?:未接通|无人接听|已停机|关机)|(?:电话|手机|号码)(?:已|已经|一直)?(?:停机|关机|无人接听|无法接通)/u.test(view);
}

const metadata = /^(?:原告|被告|上诉人|被上诉人|申请人|被申请人|公诉机关|第三人|委托(?:诉讼)?代理人|法定代表人|负责人|住所地?|住址|统一社会信用代码|组织机构代码|审判长|审判员|书记员|辩护人|执行人|经营者|原审原告|原审被告|案号|民事判决书|刑事判决书)/u;
const procedure = /本院|人民法院|诉讼请求|诉讼费|案件受理费|审理|立案|开庭|到庭|答辩|缺席|审判|质证|举证|证据|辩称|诉称|查明|公诉|判决|裁定|调解|起诉|诉至|上诉|执行费|仲裁|人民检察院|事实[与和及]理由|予以支持|予以采信|不予支持|依法|判令|诉请|诉讼代理人/u;
const transaction = /利率|月息|还清|付清|到期|结息|本息|保证责任|借款|借贷|借据|欠条|借条|欠款|出借|借给|利息|本金|还款|偿还|归还|担保|清偿|支付|给付|货款|合同|签订|签署|转账|收款|收据|转款|汇款|违约金|赔偿|欠付|拖欠|交付|贷款|债务|债权|履行|逾期|约定|结算|催讨|催收|返还|收取|结清|欠下|欠原告|欠被告/u;
const numbered = /^(?:[（(][0-9一二三四五六七八九十]+[）)]|[0-9一二三四五六七八九十]+[、.．])/u;
const dateOrAmount = /\d{2,4}年|\d+月\d+日|\d[\d,.，]*[万亿]?元/u;
const narration = /(?:已|未|曾|于|尚|仍|经|后|向|原告|被告|双方|为|系|共|合计|过程|至今|日|月|期间|由|按|手续|签字|约为|%|％|明确|计付|归还|规定|方式|出具|多次|发生|存在|提供|确认|达成|期限|届满|要求|有|了)/u;
const petition = /^(?:请求(?:依法)?(?:判令|判决|法院|裁定|驳回|支持|支付|返还|赔偿)|诉讼请求[：:]|诉请[：:]|恳请法院)/u;
const blocked = /[？！?!“”「」『』"\x60]|假如|如果|假设|谣传|示例|例句|练习|模板|据说|能否|是否|为什么|怎么|希望|我认为|我觉得|请问|(?:^|[，,])请(?:你|您|尽快|务必|立即)/u;

export function reportedCondition(s) {
  return /^(?:原告|被告)[\p{Script=Han}×\d]{0,12}(?:诉称|辩称)[：:，,]如果[^，,。！？；;]{2,90}[，,][^，,。！？；;]{0,16}(?:就|则)[^，,。！？；;]+。?$/u.test(s) &&
    transaction.test(s) && !blocked.test(s.replace("如果", ""));
}

// A reported request with no quoted relief is a statement. A list of
// requested remedies is a petition, including immediately numbered items.
export function requestedRelief(s, continuation = false) {
  if (blocked.test(s) || /撤回|放弃|被驳回|不予支持|未提出|未向.{0,12}提出|没有提出|不再|未请求|否认|曾请求|已请求|请求.{0,30}被拒绝|假如|若是|倘若|尚未|已撤销/u.test(s)) return false;
  const relief = /判令|判决|驳回|给付|偿还|承担|支付|赔偿|负担|归还|返还|清偿|支持.{0,12}诉讼请求/u;
  const heading = /^(?:[^，,：:。；;]{1,36}(?:提出|提起|变更|增加))?(?:诉讼请求|上诉请求|诉请|请求)(?:如下)?[：:]/u.exec(s);
  if (heading && relief.test(s.slice(heading[0].length))) return true;
  if (/^请求[一二三四五六七八九十\d]+[、.．](?:依法)?判(?:决|令)/u.test(s)) return true;
  if (continuation && (numbered.test(s) || /^利息.{1,140}[；;][二三四五六七八九十\d]+[、.．]本案诉讼费/u.test(s)) &&
      relief.test(s) && !/判决如下|裁定如下|查明|本院认为|事实[与和及]理由/u.test(s)) return true;
  return /(?:^|[，,；;])(?:故|现|特|遂)?(?:请求(?:法院|本院)?|请法院|恳请(?:法院|本院))(?:依法)?(?:判令|判决|支持.{0,12}诉讼请求)/u.test(s) &&
    !/^(?:本院|法院|被告辩称)|(?:请求|判决).{0,16}(?:的事实|的证据|的行为)/u.test(s);
}

function financialReport(s) {
  if (/^(?:特立|特此|今立|此|特)?(?:此据|为据|为证|此证|此条|此借条|此借据|此欠条|此收条|此证明)[。；]?$/u.test(s)) return true;
  if (/^(?:原告|被告)[\p{Script=Han}]某{1,2}\d*(?:(?:原告|被告)[\p{Script=Han}]某{1,2}\d*)+[。；]?$/u.test(s)) return true;
  if (/^(?:原告|被告).{0,32}(?:立有|立下|书写|写下|开具).{0,12}(?:借条|收条|借据|欠条)|^(?:后|此后|至今).{0,6}(?:未还|未付).{0,6}(?:付息|本息|利息)|(?:欠款人|借款人|收款人|出借人|立据人)[：:]?.{1,15}(?:签章|签名|签字|按印)|(?:户籍|身份|居住|户口).{0,18}(?:证明|一份|复印件)|^(?:另|其他)?(?:关于)?(?:事实|证据|理由|情况|争议).{0,12}如下[：:。]/u.test(s)) return true;
  if (/^(?:本案|[^。]{1,24}(?:辩称|诉称|庭审中|陈述|主张))|(?:向|给)(?:原告|被告)/u.test(s) &&
      /借过|借了|借的|借钱|偿付|借入|归还|偿还|出借|借款|收款|转账|欠款|未付/u.test(s)) return true;
  if (/(?:于|至|自)\d{4}年/u.test(s) && /变更为|注册成立|成立了|登记为|公司设立|成立于|登记成立/u.test(s)) return true;
  if (/^(?:借款人|出借人|收款人|欠款人|立据人|担保人|还款人|经手人)[：:]?[\p{Script=Han}某×\d]{1,8}。$/u.test(s) &&
      /[：:]|某|签名|签字/u.test(s)) return true;
  if (/^(?:原告|被告)/u.test(s) && s.length <= 32 &&
      collectParties(s).introductions.some(r =>
        /^([（(][^（）()]{1,12}[）)])?[。；]?$/u.test(s.slice(r.actor.index + r.actor.word.length)))) return true;
  if (/^(?:[两二三四五各共同\d]+)?(?:原告|被告)?(?:共同)?委托(?:诉讼)?代理|^代理人[：:]|^(?:公民)?身份(?:证|号码)|^法定代表人|^[^。]{1,18}代理人[：:].{1,64}(?:律师|授权)/u.test(s)) return true;
  if (/(?:双方|原告|被告|二人|当事人)/u.test(s) &&
      /(?:系|为|是|属|成为|结为)(?:夫妻|朋友|同事|亲戚|同学|父子|母子|亲属|兄弟|姐妹|邻居)|夫妻共同债务|庭审.{0,12}认可|共同认可|拒不到庭|应诉|催款|未还|偿付/u.test(s)) return true;
  if (/^(?:本案|双方|原、被告).{0,16}(?:争议|焦点|争执|分歧).{0,6}[为是：:]/u.test(s) && /借款|本金|债务|诉讼|利息|归还/u.test(s)) return true;
  if (/(?:该款|此款|上述款项|借款|欠款|余款|该笔|该笔款项).{0,45}(?:催要|催讨|催收|催款|至今未还|未偿还|未还清|借到|未付)/u.test(s)) return true;
  if (/(?:按照|根据|依照?|依据).{0,20}(?:法律|法规|规定).{0,24}(?:起诉|提起|提出|诉至|判决)|(?:原告|被告).{0,18}(?:庭审|辩称|诉称|提交|签署|陈述|出庭|申请|起诉|承担|举证|庭上|催讨)/u.test(s)) return true;
  if (/^(?:证明|证实|用以证明|旨在证明|拟证明|为证明).{0,30}(?:系|身份|关系|借|交付|人|居住|事实)|^(?:[一二三四五六七八九十\d]+[、.．])?.{1,26}(?:证明|证据|复印件).{0,6}份[，,。]/u.test(s)) return true;
  if (/(?:原告|被告|双方|借款人|出借人|借款|借条|欠条|借据|欠款|还款|欠据|收条|借贷|债务|本金|利息)/u.test(s) &&
      /催要|催款|催促|催索|催讨|拖延|推脱|无果|未果|未还|未付|借钱|借到|借原告|借被告|欠付|签名|签字|出具|偿付|清还|无钱|未应诉|未出庭|未到庭|未答辩|未举证|未提交|缺席|无异议|予以认可|未提出异议|借支|给了|交给|尚欠|借用|结欠|收款|款项|付息|计息|为证/u.test(s)) return true;
  if (/^(?:[一二三四五六七八九十\d]+[、.．])?(?:借条|借据|收条|欠条|收据|转账凭证|身份证复印件|银行流水|借款合同|还款协议|证据清单)(?:原件|复印件)?(?:[一二三四五六七八九十\d]+[份张枚])?[。；]?$/u.test(s)) return true;
  return /(?:证明|证实|证据|认定|确认|质证|提供|提交|查明|认可以上)/u.test(s) &&
    /原告|被告|本院|证据|事实|借款|借据|借条|欠条|身份|居住|出具|在案|为凭|无异议/u.test(s);
}

// Adjacent sentences in records often omit the party name. A dated entry,
// named participant or explicit continuation still needs its own predicate.
// Never infer a speech act just because both neighbours are factual.
function linkedReport(s, previous, next, names) {
  if (!s || s.length > 900 || blocked.test(s) ||
      /^(?:请|建议|务必|禁止|立即|不得|我会|必须|请求|他认为|据称)|[‘’]|反问|示例|假设|可能|或许|打算|愿意|承诺|要求判令/u.test(s)) return false;
  const adjacent = transaction.test(previous) || procedure.test(previous) ||
    transaction.test(next) || procedure.test(next);
  const party = parties.test(s) || names.some(name => s.includes(name));
  if (party && /承担|应诉|抗辩|协议|利息|账款|债务|借条|取款|签名|提供|费用|还本|付息|汇款|偿还|催款|交通事故|经营|合伙|担保|借贷/u.test(s) &&
      /未|不|已经|于|后|向|为|经|另|系|由|至|到|时|提出|双方|共同|承认|认可/u.test(s)) return true;
  const date = dateOrAmount.test(s);
  if (party && /经传唤|缺席|应诉|在场|离开|下落不明|去向不明|失去联系|联系不上|居住|到庭|说明|更名|变更|注销|离婚|结婚|登记|死亡|去世|病故|经营|承包|受雇|供职|委托|受托|代理|授权|辩护|股东|雇员|共同生活|同居|合伙|亲戚|朋友|同事|介绍|相识|认识|结识|夫妻|家庭|信任|往来|雇佣|关系|和解|催|索要|拖欠|拖延|拒付|拖着|未还|未付|出借|借钱|借了|借过|借条|欠条|写下|转给|交给|打款|给了|付了|收了|签收|结算|归还|还钱|立据|收据|借据|欠债|担保|保证人|见证|代偿|证明|质证/u.test(s)) return true;
  if (!adjacent) return false;
  if (date && /生于|出生|去世|死亡|失踪|离婚|结婚|公司|登记|转入|划至|交给|取现|取款|打款|交付|付息|还本|还过|签字|签名|记载|利率|利息|借|欠|收|款项|支付|给付|现金|人民币|合计|总计|月息|到期|期限|结算|立据|催|债务/u.test(s)) return true;
  if (/^(?:[一二三四五六七八九十\d]+[、.．])?(?:委托|特别授权|一般授权|共同委托|代理|负责人|法律工作者|职务|现住|现居|住址|住所|身份证|户籍|户口|组织机构|信用代码|登记机关|曾用名|经营者|借款人|收款人|出借人|担保人|见证人|欠款人|还款人|经手人)/u.test(s) &&
      /[：:，,]|某|律师|委托|代理|复印件|一份|签名|签字/u.test(s)) return true;
  if (/^(?:[一二两三四五\d]+)?(?:原|被)告(?:方)?(?:共同|的)?委托|^.{1,12}(?:代理人|代表人|负责人|经办人|担保人|见证人|证明人)[：:，,]|(?:工作单位|法律服务所|律师事务所|法律工作者|特别授权|一般代理|授权委托书|身份证明|户籍证明)/u.test(s)) return true;
  return /^(?:后|嗣后|此后|另|期间|至今|当日|同日|次日|该|上述|经|再|双方|双方当事人|因|现|至|当时|截止|截至|其中|此笔|此款|为此|据此)/u.test(s) &&
    /未还|未付|还清|拒绝|未能|无力|催|索要|偿付|本金|利息|欠款|借钱|借款|取款|打款|转款|收款|出具|结算|签字|举证|证实|确认|证明|认定|认可|达成|签署|许诺|立据|交付|还钱|归还|调解|约定|不知情|借据|收条|借条|欠条|偿还|到期|起诉|诉至|诉请|出庭|答辩/u.test(s);
}

// A receipt can span several sentences. Only use a balanced quote with
// a documentary introduction plus a financial anchor. Keep source offsets
// intact and require independent evidence for any prose outside the quote.
export function documentarySentences(text, sentences) {
  const accepted = new Set();
  if (!isCaseRecord(text)) return accepted;
  const names = [...new Set(collectParties(text).introductions.map(r => r.actor.word))];
  for (const [i,sentence] of sentences.entries()) {
    if (linkedReport(sentence.itemText, sentences[i-1]?.itemText ?? "", sentences[i+1]?.itemText ?? "", names))
      accepted.add(sentence);
  }
  const ranges = [];
  for (const match of text.matchAll(/“([^“”]{2,900})”|"([^"]{2,900})"/gu)) {
    const quote = match[1] ?? match[2];
    const lead = text.slice(Math.max(0, match.index - 64), match.index).split(/[。！？\r\n]/u).at(-1);
    if (!/(?:借据|借条|欠条|收条|收据|合同|协议|凭证|还款计划|欠据|出具|签订|载明|写明|记载|落款|签字|欠款证明|借款时间|借款日期|证明一份)/u.test(lead) ||
        /(?:说道?|声称|表示|问道?|打电话|发消息)[：:,，]?\s*$/u.test(lead)) continue;
    if (!/(?:借|欠|收|归还|支付|本金|人民币|利息|贷款|还款|期限|汇款|转账)/u.test(quote) ||
        !/(?:元|圆|签名|签字|借款人|收款人|\d年|\d日|利率|月息)/u.test(quote)) continue;
    // A due-date or default clause in a signed instrument is a report
    // about terms. This classification never establishes a transfer.
    const terms = financialTerms(quote).replace(/(?<=按|应)(?:出借人|债权人)要求|(?<=借款人)必须(?=按|于|在)|(?<=申)请|(?<=有权)要求(?=借款人)/gu, "");
    if (blocked.test(terms) || /请|承诺|务必|禁止|必须|要求|希望|约吗|打算|喜欢|讨厌|失望|满意|不满(?![一\d]个?月)|愤怒|高兴|感谢|伤心|抱怨|感激|担心|恶劣|荒唐|可恶|痛苦|无奈|太.{1,6}了/u.test(terms)) continue;
    ranges.push({ start: match.index, end: match.index + match[0].length });
  }
  if (!ranges.length) return accepted;
  let cursor = 0, i = 0;
  for (const sentence of sentences) {
    const start = text.indexOf(sentence.itemText, cursor);
    if (start < 0) break;
    cursor = start + sentence.itemText.length;
    while (i < ranges.length && ranges[i].end <= start) i++;
    const range = ranges[i];
    if (!range || range.start >= cursor) continue;
    const before = text.slice(start, Math.max(start, range.start));
    const after = text.slice(Math.min(cursor, range.end), cursor);
    if (before && recordAct(before) !== "INFORM") {
      // A complete reporting clause may have its own short quoted title.
      // Bare lead-ins still need the stricter quote and speech-act guard.
      if (blocked.test(before)) continue;
      if (!/(?:出具|签字|签订|借条|收条|欠条|借据|欠款证明|证明一份|借款合同).{0,14}[：:,，]?\s*$/u.test(before) &&
          !/^(?:借据|借条|收据|欠条|收条|其内容|内容|载明|记载|写明|落款)(?:上|中|还)?(?:为|如下|载明|记载|写明|内容如下)?[：:,，]?\s*$/u.test(before)) continue;
    }
    if (after && !/^[\s。；;，,]+$/u.test(after) && recordAct(after) !== "INFORM") continue;
    const part = text.slice(Math.max(start, range.start), Math.min(cursor, range.end));
    if (/[“”"]/.test(part) || /借|欠|收|还款|利息|期限|签字|本金|利率|[年月日元圆]/u.test(part))
      accepted.add(sentence);
  }
  return accepted;
}

function financialTerms(s) {
  return s.replace(/如果(?=.{0,18}(?:逾期|到期|未按|不能按|未能按|不按|未还|不还|未归还|未偿还|未付|未到|未能还|不能还|到时|不及时|未能偿还|违约|不能偿还|还不清|未能归还|不归还))/gu, "");
}

export function recordAct(sentence) {
  const original = sentence.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u,"").trim();
  if (original.length > 1500) return null;
  // A short quoted title inside a report is not the narrator speaking.
  // Mask only the decision view. Never use text from inside as evidence.
  const s = original.replace(/“[^“”\r\n。！？]{1,90}”|《[^《》\r\n。！？]{1,90}》|"[^"\r\n。！？]{1,90}"/gu,"□");
  // An explicitly attributed conditional is a report, not evidence that
  // either transfer happened. Do not grant this to direct hypotheticals.
  if (reportedCondition(s)) return "INFORM";
  if (/^(?:被告|原告).{0,25}(?:辩称|诉称|答辩|表示|陈述|同意|认为|承认|认可).{0,160}希望/u.test(s) &&
      /偿还|还款|归还|宽限|调解|分期|利息|欠款|借款/u.test(s) && !blocked.test(s.replaceAll("希望",""))) return "INFORM";
  if (/借条|借据|借款合同|约定|利率/u.test(s) && /利息|利率|违约金|逾期/u.test(s) &&
      /如果/u.test(s) && !/^如果/u.test(s) && !blocked.test(financialTerms(s))) return "INFORM";
  if (/^本案.{0,18}[为是：:].{0,120}是否/u.test(s) && /请求|诉讼|法律|原告|被告/u.test(s) &&
      !blocked.test(s.replaceAll("是否", ""))) return "INFORM";
  if (/^本案.{0,12}(?:争议|焦点).{0,10}[为是：:]|(?:辩称|庭审中|证据|被告).{0,80}是否.{0,18}(?:借款|知情|归还|真实|债务|签字|成立|偿还)/u.test(s) &&
      !blocked.test(s.replaceAll("是否", ""))) return "INFORM";
  if (/(?:原告|被告).{0,20}(?:称|表示|辩解|主张|承认).{0,64}希望(?:原告|被告).{0,16}(?:借|还款|偿还|支付|宽限)/u.test(s) &&
      !blocked.test(s.replace("希望", ""))) return "INFORM";
  if (blocked.test(s) || /[?？!！]/u.test(original) ||
      /^(?:□|他说|她说|据说|据传|传言|举例|示例)/u.test(s)) return null;
  if (requestedRelief(s) || petition.test(s) && !/撤回|放弃|被驳回|不予支持/u.test(s)) return "REQUEST";
  if (/^(请|务必|必须|希望|禁止|立即|要求|切勿|不得)/u.test(s)) return null;
  if (/^(?:法定代理人|委托代理人|诉讼代理人|共同委托|执行事务合伙人|经营场所|住址|户籍|现住|代理权限|住所|统一社会信用代码|审理经过|事实与理由|原告诉称|被告辩称)/u.test(s)) return "INFORM";
  if (/^(?:原告|被告|上诉人|被上诉人|申请人|被申请人|第三人)[\p{Script=Han}0-9×*]{1,28}[。；]$/u.test(s) &&
      /某|公司|银行|合作社|中心|事务所|到庭|抗辩|意见|居住|委托|答辩|代理|缺席|举证|认可|承认/u.test(s)) return "INFORM";
  if (/^(?:依照|根据|依据|关于|按照|参照).{1,80}(?:规定|条|法|协议|约定)|^(?:经|另经)?(?:查明|查证|审查|核实)|^(?:为此|为维护|现诉至|故诉至|故请求|上述事实|以上事实|本案|另查明|庭审中)/u.test(s)) return "INFORM";
  if (metadata.test(s) && /[：:，,]|出生|住|代理|诉称|辩称|答辩|提交|到庭|起诉|诉讼|主张|陈述|认为|请求|系/u.test(s)) return "INFORM";
  if (procedure.test(s) && /[：:，,]|本院|法院|依法|查明|审理|案件|诉讼|判决|裁定|原告|被告|双方|证据|已|未|经|提出|到庭|支持|诉至/u.test(s)) return "INFORM";
  if (transaction.test(s) && (narration.test(s) || dateOrAmount.test(s) || numbered.test(s) ||
      /[：:]|约定|签字|期限|[，,].{0,8}(?:本金|利息|欠款)/u.test(s))) return "INFORM";
  if (dateOrAmount.test(s) && /原告|被告|双方|合计|共计|欠|金额|支付|期限|费用|利率|计至|截至|计算|收到|人民币|出生/u.test(s)) return "INFORM";
  if (financialReport(s)) return "INFORM";
  return null;
}

// In a record, a description of a claim is not a request from the narrator.
export function recordStructure(body) {
  body = body.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, "");
  // A quote or condition in the body does not erase an explicit heading.
  if (/^(?:事实[和与及]理由|事实依据|事实如下|经审理查明|本院查明)[：:，,]/u.test(body)) return "EXPLANATION";
  if (/^(?:[\p{Script=Han}×\d]{1,26}(?:向本院提出诉讼请求|诉称|辩称)|本案争议焦点)[：:，,]/u.test(body) &&
      !/^(?:如果|假设|示例|据说|并非)|(?:未|否认|没有)(?:向本院提出诉讼请求|诉称|辩称)/u.test(body)) return "TOPIC";
  if (blocked.test(body) || /(?:尚未|无法|不能|没有|未能)查明/u.test(body)) return null;
  if (/^(?:经审理|经审查|本院经审理|本院审理|本院经审查)(?:查明|认定)|^(?:本院|法院)(?:依法)?(?:认定|确认)(?:以下|下列|如下|本案)?(?:案件)?事实|^(?:根据|综合).{1,80}本院(?:确认|认定)(?:以下|如下|下列|本案)?事实/u.test(body))
    return "EXPLANATION";
  if (/^(?:[^，,。；;：:]{1,36}向本院提出诉讼请求|诉讼请求如下|事实及理由|被告.{0,24}辩称|原告.{0,24}诉称)[：:，,]/u.test(body))
    return "TOPIC";
  if (/^(?:本院|法院)?(?:经审理|经审查)?(?:查明|另查明)|^(?:事实[与和及]理由|事实[与和及]依据|理由如下|事实如下)[：:,，]|^(?:本院|法院)(?:经审理)?认为/u.test(body))
    return "EXPLANATION";
  if (/^(?:本院(?:依法)?)?(?:判决|裁定)如下[：:]|^本院(?:依法)?(?:判决|裁定)(?:驳回|准许|维持|撤销)/u.test(body))
    return "CONCLUSION";
  if (/^(?:原告|被告|上诉人|申请人|本院).{0,96}(?:纠纷一案|纠纷案|一案[，,])/u.test(body) ||
      /^(?:民事|刑事|行政)(?:判决|裁定)书[。 ]*$/u.test(body)) return "TOPIC";
  if (/^(?:原告|上诉人|申请人).{0,48}(?:诉称|向本院提出诉讼请求|提出上诉请求)[：:,，]|^(?:诉讼请求|上诉请求)[：:]/u.test(body))
    return "TOPIC";
  return null;
}
