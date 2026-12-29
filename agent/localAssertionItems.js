import { hanlpRows } from "./localEvidence.js";
import { convertAssertions } from "./assertionEvidence.js";
import { positions, requireValue } from "./contract.js";
import { sourceSentences, sourceSentenceRanges } from "./grounding.js";
import { moneyEvidence } from "./moneyEvidence.js";
import { timeEvidence } from "./timeEvidence.js";
import { sentenceLabel } from "./localSentiment.js";
import { classify } from "./localIntent.js";

// Local, source-only assertion grammar. Every slot comes from a *capture* in
// one complete statement. Do not search the document for a plausible actor,
// resolve omitted subjects, or trust a generated label to choose the roles.
const insufficient = "localEvidenceInsufficient";
const length = value => Array.from(value).length;
const actor = String.raw`[\p{Script=Han}]{2,14}?[0-9]{0,4}`;
const noun = String.raw`[\p{Script=Han}A-Za-z0-9]{1,20}?`;
const date = String.raw`(?:[0-9]{4}年)?[0-9]{1,2}月[0-9]{1,2}日`;
const time = "(?:(?:今天|昨天|昨日|前天|当日|当天|次日|昨夜|(?:上)?(?:周|星期)[一二三四五六日天]|" +
  date + ")(?:清晨|早上|上午|中午|下午|傍晚|晚上)?|清晨|上午|中午|下午|傍晚|晚上)";
const prefix = "^(?:[📦🚚📄]️? *)?(?:(?<time>" + time + ")[，,]?)?";
const sender = "(?<sender>" + actor + ")";
const recipient = "(?<recipient>" + actor + ")";
const theme = "(?<theme>" + noun + ")";
const completed = "(?:已经|曾经|刚刚|当场|正式|随后|亲手|已|曾|刚|也)?";
const transferTo = "(?<verb>移交给|交付给|转交给|交还给|归还给|递交给|送交给|转给|交给|递给|送给|还给)";
const transfer = "(?<verb>交付|移交|递交|提交|送交|转交|交还|归还|返还|赠送)";
const payment = "(?<verb>支付|转账|汇款|偿还|赔偿|给付)";
const amount = "(?<theme>(?:人民币)?[0-9,.，．]{1,25}[万亿]?(?:元|美元|港元|日元|欧元|英镑|新加坡元))";
const directed = "(?<verb>拜访|访问|采访|表扬|批评|聘请|慰问|接见)";
const participation = "(?<verb>主持|主办|承办|举办|召开|参加|出席)";
const affiliation = "(?<verb>任职于|供职于|就职于|就读于)";
const meeting = /(?:发布会|研讨会|交流会|运动会|座谈会|听证会|招聘会|培训会|说明会|会议|论坛|竞赛|比赛)$/u;
const isParticipation = /^(?:主持|主办|承办|举办|召开|参加|出席)$/u;
const isAffiliation = /^(?:任职于|供职于|就职于|就读于)$/u;
const located = "(?:在(?<location>[\\p{Script=Han}]{0,8}?(?:办公室|会议室|图书馆|实验室|大厅|展厅|前台|仓库|工厂|车站|机场|码头|学校|银行|医院)))?";
const before = prefix + sender + "(?:于(?<when>" + time + "))?" + located + completed;
const grammar = [
  before + "(?:把|将)" + theme + completed + transferTo + "了?" + recipient,
  before + "(?:向|给)" + recipient + completed + transfer + "了?" + theme,
  before + transfer + "了?" + theme + "给" + recipient,
  before + transferTo + "了?" + recipient + "(?<theme>[一二两三四五六七八九十0-9]{1,3}[份本张把台件袋箱部套]" + noun + ")",
  prefix + theme + "(?:已经|已)?(?:由|被)" + sender + completed + transferTo + "了?" + recipient,
  before + transfer + "了?" + theme,
  before + "(?:向|给)" + recipient + completed + payment + "了?" + amount,
  before + payment + "了?" + amount,
  before + directed + "了?" + recipient,
  before + participation + "了?" + theme,
  before + affiliation + recipient,
].map(pattern => new RegExp(pattern + "[。；;，,]?$", "du"));

// Do not let a noun slot absorb a negation, another verb, a coordinator or
// a modal suffix. A suffix indicating an artifact is necessary, not enough:
// e.g. 把钥匙交给甲方并把资料交给乙方 is not one transfer.
const unsafe = /[未没不无非否疑假若如或与及并又再但而将拟想愿应欲可能才说听暂需须让拒称已曾把由被给向至吗吧呢了]|谎报|谎称|假装|错称|即将|预定|据传|据说|看来|仿佛|准备|回头|日后|后天|原本|依照|奉命|打算|计划|要求|请求|停止|撤销|取消|表示|传言|证实|预计|承诺|明天|明日|下周|随后|正式|亲手|当场|转交|交付|移交|提交|递交|交还|归还|支付|付款|收到|签收|签字|审核|确认|负责|代为|有人|自己|对方|该人|委托|代替|代交|提醒|之后|之前|完成|失败|成功|时$/u;
const notActor = /[要和在请正他她其据谣会]|[于的也恐竟代问后得敢待试别]$|原告|被告|大家|旁人|某人|次日|当日|早上|上午|中午|下午|晚上/u;
const familyName = /^(?:欧阳|诸葛|司马|上官|[赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜谢邹柏窦章苏潘葛范彭郎鲁韦马苗方俞任袁柳史唐薛雷贺倪汤罗毕郝安常傅齐康伍余顾孟黄萧尹姚邵汪祁毛戴宋熊纪舒董梁杜阮林钟徐高夏蔡田胡霍万段郭陆叶邱丁程闫白石贾崔廖江邓赖肖龚黎易卢刘邢侯温骆莫农])$/u;
// Three-character names and trailing modals share the same shape. Require
// a matching HanLP span rather than e.g. swallowing the 得 in 郑明得把….
function isName(value) {
  if (!/^\p{Script=Han}{2,4}$/u.test(value)) return false;
  const chars = Array.from(value);
  return (chars.length === 2 && familyName.test(chars[0])) ||
    (chars.length === 3 && /^(?:先生|女士|师傅|老师|班长|组长|科长|领班)$/u.test(chars.slice(1).join("")) && familyName.test(chars[0])) ||
    (chars.length >= 3 && familyName.test(chars.slice(0,2).join("")));
}
const group = /^(?:[甲乙丙丁]方|[\p{Script=Han}]{1,9}(?:集团|公司|书店|出版社|小学|中学|大学|学院|医院|研究院|研究所|银行|基金会|中心|协会|图书馆|工作室|派出所|实验室|项目组|小组|部门|分馆|班|组|科|岗|队))$/u;
const objectNoun = /(?:资料|原件|复印件|副本|正本|材料|文件|合同|协议|案卷|档案|单据|信件|表格|手册|清单|证物|凭证|书|票据|单|表|证|卡|钥匙|书籍|图纸|账本|账册|账簿|纪要|记录本|笔记本|日志|证件|印章|公章|发票|收据|报告|底稿|文稿|样品|样本|样机|货物|物资|照片|地图|相机|画册|纸张|画笔|信封|包裹|工具|设备|仪器|电脑|手机|硬盘|U盘|箱|电台|车辆|自行车|背包|合同书|申请书|证书|项目|工程|权限)$/u;
const bareName = /^(?:今天|昨天|昨日|前天|当日|当天|次日|昨夜|上午|下午|周[一二三四五六日天]|星期[一二三四五六日天]|当事人|申请人|被告|原告|双方|大家|某人|某某|后来|马上|还有|只能|终于|代理人|原定|本来|即将|计划|正在)$/u;

function validActor(value, start, names) {
  if (!value || unsafe.test(value) || notActor.test(value) || bareName.test(value)) return false;
  return /^\p{Script=Han}某(?:某|[甲乙丙丁])?[0-9]{0,4}$/u.test(value) ||
    (value.startsWith("小") && familyName.test(value.slice(1))) ||
    isName(value) || group.test(value) ||
    names.has(start + ":" + (start + length(value)));
}

function validTime(value) {
  if (!value || !/月/u.test(value)) return true;
  const day = value.split("日")[0] + "日";
  // Use a leap year only to validate a yearless February 29. Never emit it.
  const full = day.includes("年") ? day : "2000年" + day;
  return timeEvidence(full).some(candidate => candidate.word === full);
}

// A same-participant receipt can corroborate an otherwise unfamiliar object.
// Both the recipient and thing must be repeated *literally* in the next
// clause of the same statement. Do not lift names or roles from elsewhere.
function corroborates(value, recipient, theme) {
  if (!value || !recipient || !theme) return false;
  const next = value.replace(/[。；;，,]$/u, "");
  if (!next.startsWith(recipient) || !next.endsWith(theme)) return false;
  const middle = next.slice(recipient.length, next.length - theme.length);
  return /^(?:(?:已经|随后|当场|现场|正式|已))?(?:签收|收下|接收|收讫|接过|保管|点收|登记|入库)了?$/u.test(middle);
}

function bind(task, text, record, names, nextRecord) {
  const {itemText, occurrence} = record;
  const base = positions(text, itemText)[occurrence];
  const proofs = new Map();
  for (const rule of grammar) {
    const match = rule.exec(itemText);
    if (!match) continue;
    const {sender, recipient, theme, time, when, location, verb} = match.groups;
    // Membership is a state/edge, not an inferred employment or enrolment event.
    if (isAffiliation.test(verb) && (task !== "relations" || !group.test(recipient))) continue;
    const receipt = /[，,]$/u.test(itemText) && !!nextRecord &&
      corroborates(nextRecord.itemText, recipient, theme);
    const start = key => base + length(itemText.slice(0, match.indices.groups[key][0]));
    if ((time && when) || !validTime(time ?? when) || (location && unsafe.test(location)) ||
        !validActor(sender, start("sender"), names) ||
        (recipient && (!validActor(recipient, start("recipient"), names) || sender === recipient))) continue;
    if (theme && /元$/u.test(theme)) {
      if (!moneyEvidence(itemText, {judgment:true}).some(m => m.word === theme &&
          m.start === start("theme") - base)) continue;
    } else if (theme && (unsafe.test(theme) || /和|将会|需要|要把|申请交|通知|安排|出具|签订|签署/u.test(theme) ||
        (isParticipation.test(verb) ? !meeting.test(theme) :
          !objectNoun.test(theme) && !(receipt && /^[\p{Script=Han}A-Za-z0-9]{2,14}$/u.test(theme))))) continue;
    const role = key => {
      const itemText = match.groups[key];
      const index = positions(text, itemText).indexOf(start(key));
      requireValue(index >= 0, insufficient);
      return {itemText, occurrences:[index]};
    };
    // Preserve the recipient as the relation endpoint and the thing as the
    // event object. Without a recipient the direct object is the endpoint.
    const subject = role("sender"), target = recipient ? role("recipient") : role("theme");
    const event = {subject:[subject], object:[theme ? role("theme") : target]};
    if (time || when) event.time = [role(time ? "time" : "when")];
    if (location) event.location = [role("location")];
    const evidence = {...record,label:verb};
    const proof = {
      relations: {...evidence,subject,object:target},
      events: {...evidence,roles:event},
    };
    proofs.set(JSON.stringify(proof), {row: proof[task], receipt});
  }
  requireValue(proofs.size === 1, insufficient);
  return proofs.values().next().value;
}

// A complete independent statement can stand next to background prose.
// Do not detach comma clauses, conditional context, dialogue or examples.
// The caller still has to check full-document role coordinates.
export function localAssertionItems(task, text, nlp) {
  requireValue(task === "relations" || task === "events", "localTaskUnsupported");
  requireValue(typeof text === "string" && text.length <= 32768 && text.isWellFormed() &&
    length(text) <= 16384 && !/[“”‘’「」『』"《》？！?!]/u.test(text) &&
    (text.match(/[。；;\r\n]+/gu)?.length ?? 0) <= 128, insufficient);
  // Keep a date prefix with its clause. Never break up a grouped amount.
  const datePrefix = new RegExp("^(?:[📦🚚📄]️? *)?" + time + "$", "u");
  const boundary = /[。；;\r\n]+|[，,]/gu;
  requireValue((text.match(boundary)?.length ?? 0) <= 384, insufficient);
  let from = 0;
  const records = sourceSentences(text, boundary, index => {
    if (/[，,]/u.test(text[index]) && (
      /[0-9]/u.test(text[index-1]) && /[0-9]/u.test(text[index+1]) ||
      datePrefix.test(text.slice(from, index).trim()))) return false;
    from = index + 1;
    return true;
  });
  requireValue(records.length && records.length <= 128 &&
    records.every(record => length(record.itemText) <= 128), insufficient);
  const names = new Set();
  const javaRows = hanlpRows(nlp);
  if (javaRows)
    for (const row of javaRows.slice(0, 4096)) {
      if (!Array.isArray(row)) continue;
      const [a,b,tag] = row;
      if (Number.isSafeInteger(a) && Number.isSafeInteger(b) && b>a &&
          ["PERSON","ORGANIZATION"].includes(tag)) names.add(a+":"+b);
    }
  const rows = [];
  const independent = records.length > 1 &&
    !/[：:，,；;]|举例|假如|假设|如果|倘若|若是|据说|传闻|谣言|否认|虚构|编造|不实|并非|未曾|没有|不是|并未|否定|反例|样例|示例|例如|演练|模拟|练习|测试|假装|计划|条件|可能|声称|表示|原告|被告|法院/u.test(text);
  for (let i = 0; i < records.length; i++) {
    try {
      const {row, receipt} = bind(task, text, records[i], names, records[i + 1]);
      rows.push(row);
      if (receipt) i++; // The receipt corroborates, never changes the transfer direction.
    } catch (error) {
      const background = records[i].itemText;
      if (!independent || error.code !== insufficient || classify(background) !== "INFORM" ||
          sentenceLabel(background) !== "NEUTRAL") throw error;
    }
  }
  const {items} = convertAssertions(task, rows, text);
  requireValue(items.length === rows.length && items.length > 0, insufficient);
  return items;
}

// Draft-only pass over independent full statements. Retain the exact same
// original-document binder; never detach an attributed or conditional clause,
// a quoted narrative, a question, or a neighbor needed for its role proof.
export function localPartialAssertions(task,text,nlp){
  if(!["relations","events"].includes(task)||typeof text!=="string"||text.length>32768||
    !text.isWellFormed()||/[“”‘’「」『』"《》：:，,；;]|举例|假如|假设|如果|倘若|若是|据说|传闻|谣言|否认|虚构|编造|不实|并非|未曾|没有|不是|并未|否定|反例|样例|示例|例如|演练|模拟|练习|测试|假装|计划|条件|可能|声称|表示|原告|被告|法院|小说|剧本|童话|寓言|故事|情节/u.test(text))return [];
  const names=new Set();
  for(const row of hanlpRows(nlp)??[])if(Array.isArray(row)&&["PERSON","ORGANIZATION"].includes(row[2]))names.add(row[0]+":"+row[1]);
  const rows=[];
  for(const unit of sourceSentenceRanges(text).slice(0,128)){
    if(/[？?！!]$/u.test(unit.itemText)||length(unit.itemText)>128)continue;
    const occurrence=positions(text,unit.itemText).indexOf(unit.start);
    if(occurrence<0)continue;
    try{rows.push(bind(task,text,{itemText:unit.itemText,occurrence},names,undefined).row);}catch{/* unsupported independent sentence */}
  }
  return rows.length?convertAssertions(task,rows,text).items:[];
}
