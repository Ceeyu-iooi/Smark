import { structuralSentence } from "./speechStructure.js";
import { speechEvidence } from "./speechEvidence.js";
import { contactReport, documentarySentences, isCaseRecord, recordAct } from "./localRecord.js";
import { convertItems, requireValue, validateCoverage } from "./contract.js";
import {localQuantityFacts} from "./localFactProof.js";
import { sourceSentences } from "./grounding.js";

// Sentence-level evidence, not model probabilities. Missing or contradictory
// evidence is an abstention, never the third class of the sentiment taxonomy.
const positive = [
  /喜欢|喜爱|满意|高兴|开心|快乐|愉快|欣喜|欣慰|惊喜|幸福|感激|感谢|谢谢|感动|感恩|赞赏|赞叹|赞扬|赞美|赞不绝口|赞同/u,
  /好评|放心|舒心|暖心|贴心|温馨|美好|出色|精美|精彩|完美|极佳|好极了|棒极了|超出预期|物超所值|安排合理|圆满结束/u,
  /值得(?:推荐|称赞|表扬|信赖|购买|一看)|(?:强烈|真心|特别)推荐/u,
];
const negative = [
  /讨厌|厌恶|厌烦|反感|失望|沮丧|遗憾|伤心|难过|难受|痛苦|悲伤|心痛|心寒|生气|愤怒|恼火|气愤|气死|烦躁|担心|忧虑/u,
  /焦虑|害怕|恐惧|后悔|可惜|糟糕|差劲|恶劣|糟透|糟心|失落|绝望|崩溃|令人作呕|差评|简直是灾难|浪费了?(?:时间|金钱)/u,
];

// Weak adjectives require predicate context. "做好记录" and "温差" are
// not evidence of approval and disapproval just because of 好 and 差.
const predicate = forms => new RegExp(
  "(?:^|很|真(?:的)?|太|非常|相当|特别|十分|挺|超级|真是|好(?=棒|美|赞|差|烂|糟|烦|慢))" +
  "(?:" + forms + ")(?:极了|透了|了|啊|呀|哇)*$", "u");
const praise = predicate("好(?:用|看|听|吃|喝|玩|棒)?|棒|赞|美|美丽|美味|方便|实用|细心|清晰|周到|友善|友好|耐心|热情|专业|舒适|顺利|给力|划算|靠谱|漂亮|流畅|及时|有趣|优秀|愉悦|轻松");
const complaint = predicate("差|烂|糟|难用|难看|难听|难吃|难喝|难懂|麻烦|敷衍|无聊|昂贵|生硬|烦|慢|离谱|可怕|无奈|失礼|冷漠|尴尬|难以接受");

// Handle only lexicalized negation or clear inversions. Remaining negation
// in a polar clause may change its scope, so do not guess its direction.
const favorable = /不错|不赖|没(?:有)?(?:让|令)(?:我|我们|人|大家)失望/gu;
const unfavorable = /受不了|不(?:是)?(?:太|很|够|怎么|那么|大|特别|十分)?(?:喜欢|满意|高兴|开心|快乐|愉快|舒服|舒适|方便|耐心|专业|顺利|靠谱|推荐|赞同|值得|合适|好(?:用|看|听|吃|玩)?)/gu;
const negation = /不|没|未|并非|毫无|谈不上|无从|拒绝|否认|(?<!特)别|无需|无须|绝非|难以说/u;

// Block scope-changing constructions before looking at individual clauses.
// Reporting a word, survey metric or title does not express that emotion.
const ambiguous = [
  /[“”‘’「」『』《》"'…~～]|[.]{2}|呵呵|可真|讽刺|反话|反讽|所谓|居然|竟然|偏偏|等了|迟迟|又来|才到|迟到|闪退|坏了/u,
  /但是|可是|不过|然而|虽然|尽管|却|反而|既.{1,40}又|一边.{1,40}一边|说不上|难说|哪怕|如果|假如|要是|假设|除非|倘若/u,
  /也许|可能|或许|似乎|好像|希望|期待|祝愿|据说|听说|有人说|难道|怎么会|是否|能否|要不要|说不清|一言难尽|喜忧参半/u,
  /满意度|好评率|差评率|幸福感指数|情感分类|这个词|一词|两个字|三个字|感谢信|不好意思|(?:幸福|快乐|开心)(?:路|街|巷|社区|小区|小学)/u,
  /不但|不仅|不得不|(?:满意|喜欢|高兴|开心)就|并不是不|不一定|不代表|不意味着|抑制|缓解|避免|消除|(?:^|[,，;；])(?:但|而|只是|唯独|偏|倒)/u,
];

// Neutrality needs a grounded factual predicate, an informational request
// or an explicit neutral stance. A date or number on its own is insufficient.
const factual = [
  /位于|坐落|举行|举办|召开|开幕|开会|开课|上课|开学|下课|营业|开放|开馆|闭馆|开门|关门|开通|发布|公布|宣布|通知|登记|记录|拍摄|前往/u,
  /签收|送达|转交|交给|交付|寄出|发出|发送|收到|发货|提交|上传|下载|打印|参加|签到|报名|参会|出席|开展|到达|抵达|到站|出发|启程/u,
  /开往|返回|回家|归还|购买|付款|支付|到账|新增|增加|更新|包含|包括|规定|显示|统计|测量|测得|整理|收集|填报|安装|放在|存放|设在/u,
  /建于|成立|命名为|完成|办理|启动|移至|改为|调整为|生产|推出|配备|分为|现任|担任|出生于|定于|定在|由.{1,16}(?:组成|负责)/u,
  /(?:会议|课程|活动|讲座|列车|比赛|项目|培训|考试).{0,18}(?:开始|结束|进行|举行|取消|延期)/u,
  /(?:时间|日期|地点|地址|编号|价格|数量|总数|温度|气温|长度|重量|版本|人数|名称|颜色|面积|容量|金额|费用|时长|结果|票价|距离)(?:是|为|有|共|约|达|从|在|[:：]|\d)/u,
  /(?:共计?|共有|合计|总计|有|达到|为|约|长|宽|重|高|含|剩余|售价|下降|增长|减少)[零〇一二三四五六七八九十百千万亿两\d]+(?:[.,，]\d+)*(?:个|本|人|页|项|种|层|次|条|套|件|份|台|箱|张|册|公里|米|元|度|小时|分钟|秒|%|％|℃)/u,
  /(?:今天|昨天|明天|后天|当日)是|是一(?:种|名|所|家|座|位)|在.{1,20}(?:工作|学习|值班|上班|读书|阅读|就读|任职|生活|居住)/u,
];
const information = [
  /^(?:请|麻烦你|能帮我|可以帮我).{0,12}(?:查|告诉|提供|核对|确认|发送|提交|登记|填写|回复|转交|携带|出示|保留|保持|安排|联系|说明|归还)/u,
  /几点|几号|多少|何时|何地|什么时候|在哪[里儿]?|哪天|多长时间/u,
  /(?:今天|明天|后天|下周|周[一二三四五六日天]).{0,10}(?:有|开|举行|上课).{0,8}吗$/u,
  /^(?:我|我们)(?:保证|承诺|会|将).{0,8}(?:参加|提交|出席|完成|回复|归还|到达|到场|交作业)$/u,
];
const neutralStance = /^(?:(?:我|本人|我们)(?:对此|对.{1,10})?)?(?:持中立态度|持中立立场|保持中立|态度中立|没有明显(?:的)?(?:情感)?倾向|既不喜欢也不讨厌)$/u;
const evaluative = /凭什么|好坏|褒贬|哭笑不得|很难|一般般|无所谓|无语|真够|更好|更差|怀疑|评价|评论|抱怨|投诉|夸奖|令人|忍不住|有点|不知|不满|让人|可怜|可恶|不堪|倒霉|遗失|拖延|糊弄|太.{1,6}了|破损|故障|失败|过分/u;
const anchor = /^(?:[今昨明后前]天|当日|次日|本周|下周|周[一二三四五六日天]|星期[一二三四五六日天]|(?:上午|下午|晚上|早上|中午|凌晨)?[零〇一二三四五六七八九十两\d]+(?:年|月|日|号|点|时|分|秒|[:：])|第[一二三四五六七八九十\d]+(?:项|章|条)?)+$/u;

// A numeric survey metric reports a measurement, not the narrator's
// emotion. Intercept only a qualified rate immediately followed by its value.
const measuredAttitude = /(?:不?满意|喜欢|推荐|好评|差评|担心|失望|赞同)(?:率|占比|比例)(?:约?为|是|达(?:到)?|[:：])\s*\d{1,3}(?:[.．]\d+)?\s*[%％]/u;
// Only an asserted numeric metric with no affect-bearing modifier.
const exactMeasuredAttitude = /^(?:(?:问卷|回访|报告|复核|调查|汇总|统计)(?:显示|表明|记载))?(?:不?满意|喜欢|推荐|好评|差评|担心|失望|赞同)(?:率|占比|比例)(?:约?为|是|达(?:到)?|[:：])\s*([-−－]?\d{1,3}(?:[.．]\d+)?)\s*[%％]$/u;
const statedMetric = clause => {
  const raw=clause.trim().match(exactMeasuredAttitude)?.[1];
  return raw !== undefined && /^\d/u.test(raw) && Number(raw.replace("．",".")) <= 100;
};
function clauseLabel(value) {
  if (neutralStance.test(value)) return "NEUTRAL";
  let pos = false, neg = false;
  const rest = value
    .replace(favorable, () => { pos = true; return " "; })
    .replace(unfavorable, () => { neg = true; return " "; });
  pos ||= positive.some(re => re.test(rest)) || praise.test(rest);
  neg ||= negative.some(re => re.test(rest)) || complaint.test(rest) ||
    /太(?:贵|吵|卡|脏|挤|乱|迟|过分)了?$/u.test(rest);
  if (pos || neg) {
    if ((pos && neg) || negation.test(rest) || measuredAttitude.test(value)) return null;
    return pos ? "POSITIVE" : "NEGATIVE";
  }
  if (evaluative.test(value)) return null;
  if (information.some(re => re.test(value)) || factual.some(re => re.test(value))) return "NEUTRAL";
  return null;
}

// Do not promote a first-person phrase governed by a known quotation or
// record introducer to narrator sentiment merely because quote marks were
// omitted. This is an abstention proof, not a determination of true speaker.
const attributionLead = /^(?:(?:今天|昨天|前天|上周|昨日|上午|下午|当时)[，,]?){0,2}(?:(?:他|她|他们|她们|客服|同事|老师|对方|主持人|负责人|保安|工作人员)(?:曾|刚|随后|当时)?(?:说(?:过|道)?|称|表示|提到|复述|原话是)|(?:(?:纸|便笺|合同|签收单|交接单|告示|黑板|登记表|笔记)(?:里|中|上)|(?:报道|通知|文件|材料|评审记录|书信)(?:里|中|上)|会议纪要)(?:明确|直接)?(?:写着|写道|注明|记载|载明|录有))[：:,，\s]*(?:我(?:们)?|本人)(?!方才|国|市)/u;

// Explicit after-the-fact attribution can rebind a nearby first-person
// statement even without visible quotation marks. Do not span sentences.
const externalSpeaker = "(?:访客|受访者|学员|同事|客户|旁听者|观众|借阅者|对方)";
const attributionTail = new RegExp(
  "^(?:(?:这(?:句话|段话)|此句)(?:(?:摘自|出自|转录自)" + externalSpeaker +
  "(?:的|填写的|提交的).+|由(?:工作人员|记录员|值班员)原样记录自" + externalSpeaker + ")" +
  "|(?:这是|上述内容是|以上(?:是|为))" + externalSpeaker +
  "(?:的|在.{1,12}时的|(?:发来|发出|说|提交)的)(?:原话|发言记录|反馈原话|回执))$", "u");
function externallyAttributed(value) {
  const [first, second] = value.split(/[,，;；]/u, 2).map(x => x.trim());
  return /^(?:我(?:们)?|本人)(?!方才|国|市)/u.test(first) && !!second && attributionTail.test(second);
}

export function sentenceLabel(sentence) {
  const original = sentence.replace(/[。！？?!]+$/u, "").trim();
  if (original.split(/[,，;；]/u).some(piece=>exactMeasuredAttitude.test(piece.trim())&&!statedMetric(piece))) return null;
  if (/[?？]/u.test(sentence) && original.split(/[,，;；]/u).some(statedMetric)) return null;
  const value = original.split(/([,，;；])/u).map(piece=>statedMetric(piece) ? "已经登记" : piece).join("");
  if (ambiguous.some(re => re.test(value)) || attributionLead.test(value) || externallyAttributed(value)) return null;
  const speech = speechEvidence(sentence);
  if (speech && !positive.some(re => re.test(value)) && !negative.some(re => re.test(value)) &&
      !praise.test(value) && !complaint.test(value)) return speech.sentiment;
  if (/^(?:你们?|所有人|各位|员工|工作人员)?(?:务必|必须|严禁|禁止|不得|不许)(?:立即|马上|擅自)?(?:停止操作|拍照|进入|离开|携带物品|提前离场|转发|提交材料|登记|签字)$/u.test(value))
    return "NEUTRAL";
  const clauses = value.split(/[,，;；]/u).map(s => s.trim()).filter(s => s && !anchor.test(s));
  const votes = new Set(clauses.map(clauseLabel));
  if (!votes.size || votes.has(null)) return null;
  if (/[?？]/u.test(sentence) || /[吗么吧]$/u.test(value)) {
    return votes.size === 1 && votes.has("NEUTRAL") && information.some(re => re.test(value))
      ? "NEUTRAL" : null;
  }
  if (votes.has("POSITIVE") && votes.has("NEGATIVE")) return null;
  if (votes.has("POSITIVE")) return "POSITIVE";
  if (votes.has("NEGATIVE")) return "NEGATIVE";
  return votes.has("NEUTRAL") ? "NEUTRAL" : null;
}

// Universal aspect enumeration is not lexical negation. Only rescue a
// complete, directly asserted evaluative predicate, never a reported clause,
// mixed opinion, hypothetical, or a fragment of a longer statement.
const aspectNoun = "(?:环境|味道|口味|服务|价格|质量|灯光|布置|音质|画质|做工|界面|操作|速度|稳定性|老师|助教|教学|包装|配送|口感|体验|效率|卫生|装修|性能|续航|客服)";
const universalAspect = new RegExp(
  "^(?:(?:这|那|本)(?:家(?:店|餐厅|酒店|公司|机构)|款(?:耳机|手机|产品|软件|电脑|设备)|套(?:软件|系统|方案|课程)|个(?:项目|活动|产品)|部(?:电影|手机|作品)|次(?:体验|活动|服务)))?(?:不论|不管|无论)是" +
  aspectNoun + "(?:还是" + aspectNoun + "){1,3}都(.+)$", "u");
const exactUniversalPredicate = /^(?:令人(?:惊喜|满意|失望|愉快|难过)|(?:让|令)(?:我|我们|人)(?:很|非常)?(?:开心|满意|失望)|(?:很|非常|十分|相当|特别)(?:方便|耐心|专业|周到|舒适|糟糕|出色|满意|失望|好|差)|不满意|没(?:有)?让我失望)$/u;

// Narrow source-grounded nominal facts. These are complete grammatical
// propositions, not an inference from a low confidence polarity score.
const nominalFact = /^(?:[\p{Script=Han}]{1,12}(?:菜|语|技术|算法|协议|定理|方程|节|现象|物种|方法)(?:[（(][\p{Script=Han}]{1,12}[）)])?(?:也称|又称|亦称|简称)[\p{Script=Han}]{1,12}(?:菜|语|技术|算法|协议|定理|方程|节|现象|物种|方法)|(?:该|本|这套|这个)?(?:会议|项目|系统|团队|委员会|课题组|装置|设备|课程|实验|方案|机器|平台)由[一二两三四五六七八九十百千\d]+(?:个|项|类|种|部分|台|组|门|套)(?:工作组|小组|部门|模块|部件|环节|单元|课程|任务|设备|组件|成员|实验|项目|阶段|步骤|功能|部分)(?:构成|组成)|(?:这家店|本店|门店|分店|学校|食堂|酒店|餐厅|图书馆|教学楼|实验室|办公楼|售票处|车站|服务中心)(?:刚开业没多久[，,])?在[\p{Script=Han}\d]{1,16}(?:路|街|巷|大道|校区|园区|广场|楼下|楼上|门口|附近))$/u;
const nominalRisk = /垃圾|废物|劣质|无能|难找|偏僻|脏|破旧|恶劣|不堪|糟|最好|最差|可恶|漂亮|高级|简陋|昂贵|便宜|坑|很|太|挺|严重|所谓|号称|据说|(?:好|差)评|完美/u;
function nominalNeutral(text) {
  if (!/^[^！？?!“”‘’「」『』《》"…~～]+[。]?$/u.test(text)) return false;
  const view=text.replace(/。$/u,"").trim();
  return nominalFact.test(view) && !nominalRisk.test(view) &&
    !positive.some(re=>re.test(view)) && !negative.some(re=>re.test(view)) &&
    !evaluative.test(view);
}

// An attributed evaluation is not automatically the narrator's opinion.
// Anchor the speaker or explicit metadata at a clause boundary: do not
// reject a first-person opinion merely because it talks about advertising.
const attributedClaim = /^(?:(?:今天|昨天|刚才|随后)[，,]?)?(?:[\p{Script=Han}]{0,14}(?:餐厅|店铺|酒店|店家|公司|品牌方|商家|厂商|供应商|机构|官方|媒体|广播|广告牌|广告单|宣传单|宣传册|海报|公告|报告|手册|产品介绍|报道|网站)|工作人员|负责人)(?:曾|刚|对外|明确|公开|反复)?(?:宣称|声称|宣传称|写道|写着|标称|称(?=[：:,，]))/u;
const attributedMetadata = /[,，]\s*(?:这(?:只是|仅是|就是|是)|这(?:句话|段话)(?:只是|仅是|是)|以上(?:只是|是)|上述内容(?:只是|是)|前半句(?:只是|是))(?:一(?:句|条|段))?(?:广告词|宣传语|宣传口号|广告口号|广告文案|商家的原话|对方的原话)[。！!]?$/u;
export function localAttributedOpinion(text) {
  return attributedMetadata.test(text)||attributedClaim.test(text)||/(?:满意|惊喜|失望|喜欢|讨厌)的(?:宣传语|广告词|口号)[。！!]?$/u.test(text);
}
export function localDirectSentimentLabel(text){
  const prior=sentenceLabel(text);
  if(localAttributedOpinion(text))return null;
  if(prior)return prior;
  if(mentionsOpinion(text)||/[？?]/u.test(text))return null;
  if(nominalNeutral(text))return "NEUTRAL";
  const view=text.replace(/[。！!]+$/u,"").trim();
  if(/^(?:赞{2,5}|棒{2,5})$/u.test(view))return "POSITIVE";
  const predicate=universalAspect.exec(view)?.[1];
  return predicate&&exactUniversalPredicate.test(predicate)?sentenceLabel(predicate):null;
}

export function objectiveCaseNarrative(text) {
  return /原告|被告/u.test(text) && /催讨|催要|催收|要求还款|避而不见|向.{1,12}借款/u.test(text) &&
    !/[“”"？！?!]|可恶|不满|厌恶|痛恨|不公|情绪|情感|愤|生气|伤心|可惜|恶劣|失望|气愤|恼火|痛苦|荒唐|无奈|高兴|感谢|赞同|担心|焦虑|喜欢|无耻|难过|害怕/u.test(text) &&
    !evaluative.test(text) && !positive.some(re => re.test(text)) && !negative.some(re => re.test(text)) &&
    [null, "NEUTRAL"].includes(sentenceLabel(text));
}

// Apply to both lexical votes and worker assistance. A mention of an
// evaluation, an incentive policy or reported speech is not a direct vote.
export function mentionsOpinion(sentence) {
  if (/(?:没(?:有)?|不是|并非)(?:说|表示|觉得|认为)|(?:他人|人家|客户|顾客|客服|商家|别人|有人)(?:曾经|刚刚|还)?(?:说(?!话|明)|声称|宣称|反馈称)|(?:文章|文中|范文|书上|书里|小说|电影|故事|剧本).{0,6}(?:写道|写着|说到|提到|举例)/u.test(sentence))return true;
  return /^(?:今天|昨天|刚才|当时|随后)?[，,]?(?:他|她|他们|她们|同事|同学|老师|客服|邻居|对方|顾客|客户|用户|商家|店员|朋友|负责人)(?:曾经|刚刚|曾|还|刚|又)?(?:说(?:过|道)?(?!话|明|法|服)|声称|表示|提到|转述|宣称|反馈称)/u.test(sentence) ||
    /(?:主题|标题|题目|课题|关键词|范例|例句|示例|术语|词语|字样|含义|定义|教程|研究对象).{0,20}(?:好评|差评|满意|失望|喜欢|讨厌)|(?:好评|差评)(?:分析|统计|管理|分类|样本|数据|字样|标签|示例|识别|数量|总数|数量占比|指标|标准)/u.test(sentence) ||
    /(?:禁止|不得|严禁|不允许|避免|要求|诱导|鼓励|索要|收集).{0,14}(?:好评|差评)|(?:好评|差评)(?:返现|有奖|换取|赠送|奖励|返利)/u.test(sentence);
}

export function sentimentSentenceDecision(text,evidence,sentences) {
  const record = isCaseRecord(text);
  const documents = documentarySentences(text, sentences);
  const quantityFacts=evidence?.localOnly&&!record?localQuantityFacts(text,evidence):new Map();
  return sentence => {
    const { itemText, occurrence } = sentence;
    let label = evidence?.localOnly && !record ? localDirectSentimentLabel(itemText) : sentenceLabel(itemText);
    const quantity=quantityFacts.get(itemText);
    if(quantity==="REVIEW"&&(!label||label==="NEUTRAL"))
      requireValue(false,"localSentimentScopeUncertain","数量修饰语含有评价或范围不确定，请复核。");
    if((!label||label==="NEUTRAL") && quantity && quantity!=="REVIEW" && !localAttributedOpinion(itemText) && !mentionsOpinion(itemText))
      label=quantity;
    // Information seeking and basic service requests do not imply
    // dissatisfaction. Require both speech form and a neutral object.
    if (!label && evidence?.localOnly && !record &&
        /^(?:(?:请问[，,]?)?[\p{Script=Han}]{0,14}(?:有|支持|包含|提供)(?:哪些|什么)?(?:地铁站|公交站|停车场|选项|功能|文件格式|接口|课程|座位|班次|服务)(?:吗|么)?[？?]|(?:请|麻烦您?|烦请|可以|能否)(?:帮我|为我|给我|替我)?(?:把|将)?(?:一份)?(?:修改|确认|查询|核实|更改|提供|发送|打印|取消|补发)?(?:收货地址|地址|订单|发票|车票|课表|课程表|时间表|清单|编号)(?:发给我|寄给我|给我)?(?:吗|么)?[。？?]?)$/u.test(itemText) &&
        !/为什么|怎么|难道|假如|假设|如果|据说|说|问过|怀疑|竟然|不|没|太|故障|糟|差|真|坏|取消不了/u.test(itemText))
      label="NEUTRAL";
    if (!label && evidence?.localOnly && !record && evidence.opinions instanceof Map) {
      const opinion=evidence.opinions.get(itemText);
      if (opinion==="POSITIVE" || opinion==="NEGATIVE") label=opinion;
    }
    if (evidence?.localOnly && !record && (label==="POSITIVE" || label==="NEGATIVE"))
      requireValue(!mentionsOpinion(itemText) && !localAttributedOpinion(itemText), "localSentimentUncertain", "转述或评价用语缺乏直接态度，请核对。");
    const report = record && (documents.has(sentence) || recordAct(itemText) ||
      evidence?.localOnly && contactReport(itemText));
    // In a financial record these refer to elapsed time, knowledge or a
    // delayed payment. Do not suppress any independent evaluative phrase.
    const view = report && /借|款|到期|债|催|还钱|利息|利率|本金|辩称|被告/u.test(itemText)
      ? itemText.replace(/不知(?:情|道)|不满(?=[一二三四五六七八九十\d]+个?[年月日天])|万分之|(?:转|受)让人|拖延(?=还款|偿还|支付|至今|未|不|归还|至|[，,。；;和])/gu, "□")
      : itemText;
    if (!label && report && !evaluative.test(view) &&
        !positive.some(re => re.test(itemText)) && !negative.some(re => re.test(itemText)) &&
        !/讽刺|反话|可真|难以接受|非常好|非常差|不公|荒唐|无耻|不合理|令人|太.{1,6}了|可恶|可惜|好评|差评|不满|万分|愤慨|痛恨|赞成|支持率/u.test(view))
      label = "NEUTRAL";
    if (!label && evidence?.localOnly && Number.isSafeInteger(occurrence) && evidence.verifiedSpeechFacts instanceof Set &&
        evidence.verifiedSpeechFacts.has(JSON.stringify([itemText,occurrence]))) label="NEUTRAL";
    return label;
  };
}
export function localSentimentItems(text,evidence) {
  const sentences=sourceSentences(text), decide=sentimentSentenceDecision(text,evidence,sentences);
  const raw=sentences.flatMap(sentence=>{
    const label=decide(sentence);
    if (!label && evidence?.allowStructuralGaps && structuralSentence(sentence.itemText)) return [];
    requireValue(label, "localSentimentUncertain", "此句情感依据不足，请人工核对。");
    return {...sentence,label};
  });
  requireValue(raw.length, "localSentimentUncertain");
  const items = convertItems("sentiment", raw, text);
  validateCoverage("sentiment", items, text, evidence?.allowStructuralGaps);
  return items;
}
