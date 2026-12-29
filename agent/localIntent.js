import { structuralSentence } from "./speechStructure.js";
import { speechEvidence } from "./speechEvidence.js";
import { sentenceLabel } from "./localSentiment.js";
import { contactReport, documentarySentences, isCaseRecord, recordAct, requestedRelief } from "./localRecord.js";
import { convertItems, requireValue, validateCoverage } from "./contract.js";
import { sourceSentences } from "./grounding.js";

// Explicit speech acts, not bag-of-words matches. Quoted speech may have a
// different speaker, and a single sentence can carry contradictory intents.
const uncertain = /[“”‘’「」『』"《》;；]|难道|岂非|岂不是|何尝|何必|怎么可能|谁说|莫非|不就是|不是.+吗$|万一|如果|假如|倘若|也许|说不定|但愿|要不|随便|[吧啊呗啦]$/u;
const secondAct = /[，,：:]\s*(?:请|麻烦|务必|禁止|我(?:们)?(?:答应|保证|承诺)|能否|能不能|为什么|可否|谢谢|希望)/u;
const indirect = /^(?:我|我们|她|他|他们|大家|有人|据说|小\p{Script=Han}).{0,10}(?:[询追提发]?问|知道|不清楚|不确定|关心|在意|记得|怀疑|想了解|想弄清|说)/u;
// A question mentioned by a document is not necessarily asked by its author.
const embeddedDocumentQuestion = /^(?:会议纪要|工作日志|系统记录|值班记录|调查报告|巡查记录|电子档案|会议简报|工单备注|备忘录|访谈笔记|排班台账)(?:中|里)\s*(?:提到|记载|记下|写着|提及|登记|收录|保留|注明|写明)(?:了)?\s*(?:是否|能否|可否|有无|有没有|能不能|可不可以)/u;
const interrogative = /[吗么呢]$|是否|能否|可否|有没有|是不是|什么|为何|如何|怎么|谁|哪[位里儿个条天种一]|几[点时天号次份个张]|多少|(?<!任)何[时地处人事]|多[久远大长]|.+还是.+/u;
const directQuestion = /[吗么]$|(?:什么时间|什么时候|在哪里|多少钱|几点)$/u;

// Polite action requests take precedence over a final question mark.
// Keep legal petitions distinct from reports about already rejected petitions.
const directRequest = /^(?:请问[，,]?)?(?:你|您|你们)?(?:能不能|可不可以|可以|能否|可否|能|方便)(?:请你|请您|帮我|帮忙|替我|替我们|给我|为我|帮我们|借我|给我们|把.+给我).+/u;
const politeQuestion = /^(?:请问[，,]?)?(?:你|您|你们)(?:能|可以|能不能|可不可以|能否|可否)?(?:把|帮我|帮忙|给我|陪我|替我|告诉我).+/u;
const courteous = /^(?:请(?!问|假|帖|柬|客|示|愿|款|教|求|托|罪|安|辞|来|到的)|烦请|恳请|敬请|劳烦|有劳(?:您|你)|劳驾[，,]?|麻烦(?:你|您|大家|各位|帮|把|将|给|再|查|核)|(?:我|我们)想请(?:你|您)).+/u;
const legalPetition = /^(?:(?:原告|申请人|上诉人|被告)[\p{Script=Han}·]{0,12}?(?:诉请|请求)|诉讼请求[：:]?|请求)(?:依法)?(?:判令|法院判令|裁定|撤销|驳回|支持|责令|支付|偿还|返还|确认|赔偿).+/u;
const petitionReport = /(?:已|曾|未|不|拒绝|拒不|否认|取消|放弃|撤回|撤销|驳回).{0,10}(?:请求|诉请)|(?:请求|诉请).*(?:已被|被驳回|被拒绝|被撤回|未获|不予支持|的诉讼请求|的申请|的主张|的意见)/u;
const request = /^(?:我|我们)?(?:特此)?请求(?:你|您|贵|给予|允许|帮助|批准|核查|提供|协助|处理|办理|延期|法院|退还|退款|调解|重新)/u;
const directive = /^(?:请?(?:禁止|严禁|切勿|务必|必须|立即|立刻|马上|不得(?!不|已)|不许|勿)|(?:所有人(?:员)?|全体\p{Script=Han}{0,5}|任何人|你|你们|各位|大家|乘客|员工|学生)(?:必须|不得(?!不)|务必|立即|不许)).+/u;
const commandMention = /的[\p{Script=Han}]{1,3}$|二字|标语|条例|已|曾|被|的要求|的命令|的规定|的通知|的建议|的标志/u;
const pledge = /^(?:我|我们|本人|本公司|我方|我司|本单位)(?:郑重|在此|特此|向(?:你|您|大家))?(?:承诺|保证|发誓|答应)(?!书|函|金|人|的|了|过|已|曾|刚|是|安全|质量|正常).+/u;
const definiteFuture = /^(?:我|我们|本人|本公司|我方|我司|本单位)(?:今天|明天|明早|后天|下周)?(?:一定|必定)会?(?:按时|准时|及时|尽快|完成|提交|偿还|归还|送|交|还|来|做到|解决|处理|负责|保密|兑现|帮|把|给|为|在|不再|不会)/u;
const social = /^(?:(?:非常|十分|真的|太)?(?:谢谢|感谢|抱歉|对不起)(?:您|你|你们|大家|各位|了)?(?:帮忙|支持|理解|配合|抽空回复)?|不好意思|再见|回头见|早安|晚安|早上好|下午好|晚上好|你好呀?|您好|大家好|辛苦了|(?:祝(?:你|您|大家))?(?:新年快乐|生日快乐|一路平安|万事如意))$/u;

// A declarative needs positive evidence of a fact, not just a lack of question
// marks. Require an actor or a past marker for predicates also used as commands.
const nonStatement = /^(?:把|将|去|来|不妨|不要|不用|无需|无须|先|赶紧|请(?!假|求)|建议|记得|别|让|帮|要|注意|还是|务必|立即|马上|按时|准时|尽快)|可能|应该|需要|希望|打算|必须|不得|麻烦|保证|答应|承诺|要求|责令|命令|据说|能不能|可不可以|想要|我会|我们会|一定|[呢嘛吗呀]$/u;
const finding = /^(?:本院(?:查明|认为|审理|受理|判决|认定)|经审理查明|经查|据统计|数据显示|公告显示).+/u;
const state = /^.+(?:已经|正在|刚刚|现在|升至|降至|尚未|仍未|并未|未能|未按|未在|已|曾经|于[0-9〇零一二三四五六七八九十百千万]+[年月日时]|位于|属于|共有|包括|包含|分为|显示为|[额价数期量间率长宽高温度]为|是(?!否|不)).+/u;
const subject = /^(?:原告|被告|申请人|上诉人|双方|借款人|出借人|本院|法院|公司|警方|学校|银行|系统|项目组|我(?!们?将)|他|她|该|本次|本案|已经|目前|现已|截至|近日|昨天|昨日|上周|去年|上月|前天)/u;
const action = /签订|签署|支付|汇款|转账|交付|偿还|归还|收到|送达|退回|提交|完成|借入|借款|出借|借给|购买|领取|售出|发生|发放|结清|发出|移交|生效|驳回|撤回|达成|成立|通过|到达|发布|开放|关闭|举行|开始|结束|降至|升至|增加|减少|提出申请|寄信/u;
function informative(body) {
  if (nonStatement.test(body)) return false;
  if (finding.test(body) || state.test(body)) return true;
  const completed = /^(?:.+[\p{Script=Han}]了|.+(?:昨日|昨天|上周|去年|上月|前天))/u.test(body);
  return (completed || subject.test(body)) && action.test(body);
}

export function classify(itemText) {
  // Only the decision view may omit decorations; the evidence is untouched.
  const ending = itemText.match(/[。！？!?]+$/u)?.[0] ?? "";
  const original = itemText.slice(0, itemText.length - ending.length)
    .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\p{Emoji_Modifier}\s]+/u, "").trim();
  // A conventional opening marker is not a second act. Strip just that
  // marker for decision logic; later commas, quotes and modals remain.
  const enquiryPrefix = /^请问[，,：:]\s*/u;
  const ledByEnquiry = enquiryPrefix.test(original);
  const body = original.replace(enquiryPrefix, "");
  const asking = /[?？]/u.test(ending);
  const exclaiming = /[!！]/u.test(ending);
  if (!/\p{Script=Han}/u.test(body) || Array.from(body).length > 320 || uncertain.test(body)
      || secondAct.test(body) || asking && exclaiming) return null;

  if (/(?:谁|什么|哪|怎么).{0,8}(?:都|也)|尚待|尚需|有待|还未|还没|是个问题/u.test(body) && interrogative.test(body)) return null;
  if (directRequest.test(body) || (asking && politeQuestion.test(body))) return "REQUEST";
  if (indirect.test(body) || (embeddedDocumentQuestion.test(body) && !/[吗么]$/u.test(body))) return null;
  if (ledByEnquiry && courteous.test(body) && !interrogative.test(body)) return "REQUEST";
  if (ledByEnquiry && asking && interrogative.test(body) && !courteous.test(body)) return "QUESTION";
  if (/^请问[，,]?.+/u.test(body) && (asking || interrogative.test(body))) return "QUESTION";
  if (asking) return !courteous.test(body) && interrogative.test(body) ? "QUESTION" : null;
  if (exclaiming && /^(?:给我站住|站住|停下|停止(?:操作|录音|工作|运行)|集合|撤离)$/u.test(body)) return "COMMAND";
  if (social.test(body)) return "OTHER";
  const clear = speechEvidence(itemText);
  if (clear) return clear.intent;
  if (legalPetition.test(body) || request.test(body)) return petitionReport.test(body) ? null : "REQUEST";
  if (directive.test(body)) return commandMention.test(body) ? null : "COMMAND";
  if (courteous.test(body)) return "REQUEST";
  if (interrogative.test(body)) return directQuestion.test(body) ? "QUESTION" : null;
  if (pledge.test(body) || definiteFuture.test(body)) return "PROMISE";
  // Reporting a personal attitude is informative only with a clear speaker.
  if (/^(?:我(?:们)?|本人|这(?:个|份|项|次|款|台|本)|[^，,]{1,30}(?:让|令)我|收到[^，,]{1,28}[，,]我)/u.test(body) &&
      !/请|愿意|想要|要求|务必|希望|承诺|保证|答应|建议|一定会/u.test(body) &&
      ["POSITIVE", "NEGATIVE"].includes(sentenceLabel(itemText))) return "INFORM";
  return !exclaiming && informative(body) ? "INFORM" : null;
}

/** All ordered sentences must be resolvable. Never fill gaps with INFORM/OTHER. */
function localAct(text) {
  const body=text.replace(/[。！？!?]+$/u,"").trim();
  if (!body || uncertain.test(body) || secondAct.test(body) || indirect.test(body) ||
      /说|喊|转述|曾经|据悉|表示|反问|假设|以为|希望|想要|提议|抱怨|规定|声称|文中|所说|评价|据说|的要求|的建议|难道/u.test(body)) return null;
  if (/[？?]$/u.test(text) && /^(?:请问[，,]?)?(?:可否|能否|能不能|可不可以|可以)(?:告诉|告知)我.{1,24}(?:哪|谁|何|多少|几|怎么|什么|是否)/u.test(body))
    return "QUESTION";
  if (!/[？?]/u.test(text) &&
      /^(?:这|那|该|这里|今天|刚才|\p{Script=Han}{1,10}(?:服务|质量|效率|态度|速度|味道|体验|性能|价格|口感|效果|环境|配送|做工|包装|设计|操作))/u.test(body) &&
      !/建议|务必|命令|请|承诺|保证|必须|别再|想|需要|应该|最好/u.test(body) &&
      ["POSITIVE","NEGATIVE"].includes(sentenceLabel(text))) return "INFORM";
  return null;
}
export function intentSentenceDecision(text,options,sentences) {
  const record = isCaseRecord(text);
  const documents = documentarySentences(text, sentences);
  let continuing = false;
  return (sentence,blocked=false) => {
    if(blocked){continuing=false;return null;}
    continuing = record && requestedRelief(sentence.itemText, continuing);
    const label = continuing ? "REQUEST" : classify(sentence.itemText) ??
      (options?.localOnly && !record ? localAct(sentence.itemText) : null) ??
      (options?.localOnly && record && contactReport(sentence.itemText) ? "INFORM" : null) ??
      (record ? recordAct(sentence.itemText) : null) ?? (documents.has(sentence) ? "INFORM" : null) ??
      (options?.localOnly && Number.isSafeInteger(sentence.occurrence) && options.verifiedSpeechFacts instanceof Set &&
       options.verifiedSpeechFacts.has(JSON.stringify([sentence.itemText,sentence.occurrence])) ? "INFORM" : null);
    return label;
  };
}
export function localIntentItems(text,options) {
  const sentences=sourceSentences(text), decide=intentSentenceDecision(text,options,sentences);
  const raw=sentences.flatMap(sentence=>{
    const label=decide(sentence);
    if (!label && options?.allowStructuralGaps && structuralSentence(sentence.itemText)) return [];
    requireValue(label,"localIntentUncertain");
    return {...sentence,label};
  });
  requireValue(raw.length, "localIntentUncertain");
  const items = convertItems("intent", raw, text);
  validateCoverage("intent", items, text, options?.allowStructuralGaps);
  return items;
}
