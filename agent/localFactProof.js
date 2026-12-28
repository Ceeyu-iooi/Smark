// Conservative POS-backed numerical proposition recognition for pure-local
// sentiment. Not an opinion classifier: a noun tag, count or timestamp alone
// cannot prove neutrality. Every token must align to the original document.
import {hanlpStageUsable} from "./localEvidence.js";
import {sourceSentenceRanges} from "./grounding.js";

const measureUnits=new Set("米 厘米 毫米 千米 公里 平方米 平方厘米 立方米 克 千克 公斤 吨 伏 伏特 安 安培 瓦 千瓦 赫兹 千赫 兆赫 GHz MHz Hz V A W kg cm mm m 秒 分钟 小时 天 年 月 日 度 ℃ % ％ 元 美元 人民币 页 章 层".split(" "));
const classifiers=new Set("个 台 部 本 册 张 只 颗 把 件 枚 套 组 项 位 所 座 条 扇 堂 间 种 门 块 支".split(" "));
const determiners=/^(?:该|本|这|那)(?:个|台|部|本|份|间|套|种|项|所|座|栋|辆|条)?$/u;
const knownNominal=/^(?:本书|该书|这本书|那本书)$/u;
const modifiers=/^(?:额定|天然|标准|实际|实测|平均|总|净|公称|内|外)$/u;
const risk=/仅|只有|只剩|才有|竟|居然|可惜|希望|据说|听说|如果|假如|尚未|没有|不是|不够|太|非常|特别|有点|有些|坏点|漏洞|缺陷|错误|错别字|故障|劣质|破旧|破损|糟|垃圾|短缺|缺失|昂贵|便宜|不足|过少|过多|难用|满意|喜欢|讨厌|失望|优质|优秀|出色|好用/u;
const countPredicates=new Set(["有","现有","共有","共","设有","配有","带有","附有","包括","包含","拥有"]);
const measurePredicates=new Set(["重","长","宽","高","为","是","达","约","大约","约为","大约为"]);
const field=/^(?:长度|宽度|高度|面积|重量|质量|体积|容量|电压|电流|功率|频率|周期|时长|价格|费用|距离|温度|尺寸|人数|数量|总数|额定值|额定电流|额定电压)$/u;
const number=/^(?:\d+(?:[.．]\d+)?|[零〇一二两三四五六七八九十百千万亿]+)$/u;
function noun(t){return /^n/u.test(t.tag)||t.tag==="s"||t.tag==="f";}
function nominal(ts,{object=false}={}){
  if(!ts.length||ts.length>10)return false;
  let hasNoun=false;
  for(let i=0;i<ts.length;i++){
    const t=ts[i];
    if(noun(t)||knownNominal.test(t.word)){hasNoun=true;continue;}
    if((t.tag==="vn"||t.tag==="v" && /^(?:输入|输出|连接)$/u.test(t.word))&&i+1<ts.length&&noun(ts[i+1]))continue;
    if(!object&&((i===0&&determiners.test(t.word))||(i===1&&determiners.test(ts[0].word)&&classifiers.has(t.word))||t.word==="的"&&t.tag.startsWith("u")))continue;
    if(modifiers.test(t.word))continue;
    return false;
  }
  return hasNoun;
}
const adverseWords=/^(?:破旧|劣质|低劣|破损|简陋|糟糕|恶劣|不稳定|难用)$/u;
const favorableWords=/^(?:优质|优秀|出色|好用|方便|耐用|舒适|实用)$/u;
const assertiveDegree=/^(?:很|非常|特别|相当|十分|挺|极其)$/u;
function objectJudgment(ts){
  let i=0;
  if(assertiveDegree.test(ts[0]?.word??"")&&ts[0]?.tag==="d")i++;
  const mod=ts[i];
  if(!mod||!mod.tag.startsWith("a"))return null;
  const label=adverseWords.test(mod.word)?"NEGATIVE":favorableWords.test(mod.word)&&(i>0||/优质|优秀|出色/u.test(mod.word))?"POSITIVE":null;
  if(!label)return null;
  i++;
  if(ts[i]?.word==="的"&&ts[i]?.tag.startsWith("u"))i++;
  return nominal(ts.slice(i),{object:true})?label:null;
}
function factTokens(text,ts){
  if(!ts?.length||text.length>128||/[?？“”‘’「」『』《》"'：:，,；;()（）!！]/u.test(text))return false;
  const body=ts.at(-1)?.word==="。"?ts.slice(0,-1):ts;
  if(body.length<3 || body.some(t=>t.tag==="w"&&!number.test(t.word)&&t.word!=="%"&&t.word!=="％"))return false;
  // Explicit subject, quantitative operator, measure/count and complete
  // nominal complement. Never strip adjectives or discard a modifier.
  const i=body.findIndex(t=>t.tag==="m"&&number.test(t.word));
  if(i<1||i===body.length-1)return false;
  const before=body.slice(0,i),tail=body.slice(i+1);
  let split=before.length-1;
  // Multi-token predicates such as 配 + 有 and 共 + 有.
  const two=before.slice(-2).map(t=>t.word).join("");
  let op=before.at(-1).word;
  if(countPredicates.has(two)||measurePredicates.has(two)){op=two;split--;}
  let base=before.slice(0,split);
  // A measured approximate value may follow a direct dimensional predicate.
  if(["约","大约"].includes(op)&&base.length&&measurePredicates.has(base.at(-1).word)){
    op=base.at(-1).word;base=base.slice(0,-1);
  }
  const unit=tail[0].word,complement=tail.slice(1);
  if(countPredicates.has(op)&&nominal(base)){
    if(classifiers.has(unit)){
      const judgment=objectJudgment(complement);
      if(judgment && !/仅|只有|只剩|才有|竟|居然|可惜|希望|据说|听说|如果|假如|尚未|没有|不是|不够/u.test(text))return judgment;
    }
    return (classifiers.has(unit)&&nominal(complement,{object:true})||measureUnits.has(unit)&&!complement.length);
  }
  if(measurePredicates.has(op)&&nominal(base)&&measureUnits.has(unit)&&!complement.length)return true;
  // Technical specification without an overt copula: a nominal attribute
  // such as 额定电压 followed by a value and validated unit.
  return nominal(before)&&field.test(before.at(-1).word)&&measureUnits.has(unit)&&!complement.length;
}

// An inventory is a closed composition of asserted technical objects, not
// a positive review. A source-aligned token table and complete enumeration
// are required; bare nouns and missing/evaluative features are not evidence.
// Known compound spellings allow HanLP's occasional split of product terms,
// but no unconsumed characters or arbitrary adjectives are accepted.
const inventoryItem=/^(?:(?:数字|液晶|无线|有线|机械|光学|外置|内置|原装|标准|操作系统|系统|驱动|恢复|杀毒|独立|集成|双核|四核|小键盘|(?:AMD|Intel|英特尔|奔腾)\s*(?:双核|四核)?|\d+(?:\.\d+)?\s*(?:GB|G|TB|T|寸|英寸|芯)))*(?:电脑|计算机|电视|显示器|显示屏|键盘|鼠标|硬盘|固态硬盘|CPU|处理器|光盘|恢复盘|系统盘|驱动|驱动盘|摄像头|网卡|接口|USB接口|电池|软件|蓝牙|指纹|指纹识别|独显|集显|显卡|包|电源|适配器|数据线|音箱|麦克风|耳机|触控板|小键盘|说明书)$/iu;
const systemItem=/^(?:XP|Windows(?:\s*(?:XP|7|8|10|11|Vista))?|Vista|DOS|Linux|Ubuntu|Android|iOS|macOS)(?:\s*(?:家庭版|专业版|企业版|中文版|版本|系统)){0,3}$/iu;
const inventorySubject=/^(?:房内|室内|房间内|客房内|客房|房间|设备|该设备|本机|机器|电脑|笔记本|该电脑|这台电脑|产品|盒内|包装内|箱内)?(?:自带|内带|附带|带有|配有|预装|内置|设有|装有|包含|包括|带|有)(?:了)?/u;
const inventoryContinuation=/^(?:还|又|也)(?:自带|内带|附带|带有|配有|预装|内置|设有|装有|带|有|是)(?:了)?/u;
function inventoryProof(text,ts){
  if(text.length>160||!ts.length||risk.test(text)||/[?？“”‘’「」『』《》"':：()（）]/u.test(text)||
      /不|没|未|略|不足|缺|少|贵|便宜|很好|很差|很小|很大|强劲|方便|适合|好用|够用|稳定|希望|打算|计划|宣称|宣传|假货|正版|山寨|劣|破/u.test(text))return false;
  const view=text.replace(/[。！!]$/u,"").trim();
  if(!ts.some(t=>noun(t)||t.tag==="l"))return false;
  // Exact version assertion, not all "是/为" clauses.
  if(/^操作系统(?:为|是)/u.test(view))return systemItem.test(view.replace(/^操作系统(?:为|是)/u,""));
  const parts=view.split(/[,，;；]/u).map(x=>x.trim());
  if(!parts.length||parts.length>8||parts.some(x=>!x))return false;
  let asserted=false;
  for(let part of parts){
    const prefix=part.match(inventoryContinuation)?.[0]??part.match(inventorySubject)?.[0];
    if(prefix){asserted=true;part=part.slice(prefix.length).trim();}
    else if(/都有$/u.test(part)){asserted=true;part=part.slice(0,-2).trim();}
    // Every conjunct belongs to the same enumerated inventory. No unparsed
    // predicate, adjective, count complaint or evaluation may remain.
    const items=part.split(/(?:以及|和|、|与)/u).map(x=>x.trim());
    if(!items.length||items.length>8||items.some(x=>!inventoryItem.test(x)&&!systemItem.test(x)))return false;
  }
  return asserted;
}

// Explicit aspect-predicate evaluation, independent of any review-domain
// subject inventory.  Consume the complete POS-aligned nominal subject,
// optional degree/one negation, and a closed evaluative predicate.  A bare
// physical measurement (e.g. "硬盘声音大") has no such proof.  Do not infer
// polarity by skipping an unknown modifier, conjunction, or quoted clause.
const aspectHeads=/^(?:手感|做工|质量|品质|设计|性价比|服务|态度|服务态度|口感|味道|体验|卫生|环境|售后|配送|物流|包装|效率|性能|配置|散热|画质|音质|外观|外形|操作|界面|效果|噪音|噪声|声音|速度|续航|隐私性)$/u;
const strongAspect=/^(?:一流|扎实|精致|精良|合理|人性化|信得过|可信赖|强劲|均衡|漂亮|舒适|舒服|流畅|清晰|周到|专业|耐心|快捷|优质|出色|良好|满意|到位|贴心|好|不错)$/u;
const adverseAspect=/^(?:粗糙|敷衍|恶劣|糟糕|差劲|难用|难受|不合理|不人性化|不好|很差|不行|差|一般)$/u;
const gradeAspect=/^(?:性价比|效率|性能)$/u;
const noiseAspect=/^(?:噪声|噪音|声音)$/u;
const degreeWord=/^(?:也|还|仍|非常|很|太|相当|十分|挺|蛮|比较|超|超级|特别|实在|真|真心|真的|确实)$/u;
const aspectRisk=/说|称|宣|广告|标语|例句|标题|术语|标准|规定|要求|假设|假如|如果|试图|可能|应该|需要|希望|期待|似乎|据|听|转述|调查|问卷|指标|评级|系数|测量|数据|统计|%|％|好坏|优劣|是否|不一定|不算|不是|并非|未必|没有|不要|必须|将会|而非|但是|虽然|不过|可惜|然而|只是|却|反而|吗|么|[？?："“”'‘’《》()（）…~～]/u;
function aspectClause(ts){
  if(!ts.length||ts.length>20)return null;
  const words=ts.map(t=>t.word);
  for(let headEnd=1;headEnd<ts.length;headEnd++){
    // The head may be split (手+感, 服务+态度). Its prefix must be a
    // complete noun phrase, rather than arbitrary characters ending in a cue.
    for(let headStart=Math.max(0,headEnd-3);headStart<headEnd;headStart++){
      const head=words.slice(headStart,headEnd).join("");
      if(!aspectHeads.test(head)||!ts.slice(headStart,headEnd).every(t=>noun(t)||t.tag==="vn"||t.tag==="v"||t.tag==="l"||t.tag==="a"||head==="性价比"&&t.word==="比"&&t.tag==="p"))continue;
      const prefix=ts.slice(0,headStart);
      if(prefix.length>9||prefix.some((t,i)=>!((noun(t)&&!/^nr|^ns/u.test(t.tag))||t.tag==="l"||t.tag==="vn"||i===prefix.length-1&&i>0&&t.tag==="v"&&noun(prefix[i-1])&&/^(?:效率|速度|体验|效果|质量)$/u.test(head)||t.word==="的"&&t.tag.startsWith("u")&&i>0||determiners.test(t.word))))continue;
      if(prefix.length&&prefix.at(-1).word==="的"&&prefix.length===1)continue;
      let end=ts.length;
      while(end>headEnd&&/^(?:了|的|啊|呀|哦|呢)$/u.test(words[end-1])&&/^[uy]/u.test(ts[end-1].tag))end--;
      if(end<=headEnd)continue;
      let i=headEnd,neg=false,negDegree=false,excess=false;
      while(i<end&&degreeWord.test(words[i])&&ts[i].tag==="d"){
        excess||=words[i]==="太";i++;
      }
      if(i<end&&words[i]==="不"&&ts[i].tag==="d"){
        neg=true;i++;
        if(i<end&&/^(?:太|很)$/u.test(words[i])&&ts[i].tag==="d"){negDegree=true;i++;}
      }
      const pred=words.slice(i,end).join("");
      if(!pred||end-i>4||!ts.slice(i,end).every(t=>/^[avbldigz]/u.test(t.tag)||t.word==="化"||t.word==="得"||t.word==="过"))continue;
      // Only conventional evaluative dimensions, not a default polarity
      // for high, low, large, small, or another physical adjective.
      if(noiseAspect.test(head))return excess&&!neg&&/^(?:大|响)$/u.test(pred)?"NEGATIVE":null;
      if(gradeAspect.test(head)&&/^(?:高|低)$/u.test(pred)&&!neg)return pred==="高"?"POSITIVE":head==="性价比"||head==="效率"?"NEGATIVE":null;
      if(strongAspect.test(pred)&&!(/^不错$/u.test(pred)&&neg))return neg?"NEGATIVE":"POSITIVE";
      if(adverseAspect.test(pred)&&!neg)return "NEGATIVE";
      if(neg&&pred==="差"&&!excess&&!negDegree)return "POSITIVE";
    }
  }
  return null;
}
// A measured operating condition is not itself the conclusion. Parse
// its complete nominal subject and percent assertion before a time linker;
// evaluate the *following* predicate rather than donating NEUTRAL from
// the measurement to the resource/performance assessment.
function temporalAspectProof(text,ts){
  if(text.length>100||aspectRisk.test(text.replace(/\d+(?:[.．]\d+)?[%％]/gu,"")))return null;
  const i=ts.findIndex(t=>t.word==="时"||t.word==="时候");
  if(i<4||i>10)return null;
  const head=ts.slice(0,i),v=head.length-3;
  if(!["达到","达","为"].includes(head[v]?.word)||!number.test(head[v+1]?.word??"")||
      head[v+1]?.tag!=="m"||!["%","％"].includes(head[v+2]?.word)||
      !/^\d+(?:[.．]\d+)?$/u.test(head[v+1].word)||Number(head[v+1].word.replace("．","."))>100||
      !head.slice(0,v).every(t=>noun(t)||t.tag==="vn"||t.tag==="v"&&t.word==="占用"))return null;
  const subject=head.slice(0,v).map(t=>t.word).join("");
  if(!/^(?:CPU(?:占用(?:率)?)?|处理器(?:占用率)?|负载(?:率)?|负荷(?:率)?|内存(?:占用率)?|电量|电池电量|使用率)$/iu.test(subject))return null;
  let tail=ts.slice(i+1);
  if(/^[。！!.]+$/u.test(tail.at(-1)?.word??""))tail=tail.slice(0,-1);
  if(!tail.length||tail.some(t=>t.tag==="w"))return null;
  // Explicit adjectival sufficiency of a computational resource: don't
  // label ordinary quantity assertions or unqualified shortage as opinion.
  if(/^(?:内存|存储空间|存储容量)$/u.test(tail[0].word)&&noun(tail[0])&&
      tail.slice(1,-1).length>=1&&tail.slice(1,-1).every(t=>t.tag==="d"&&/^(?:还|仍|依然|依旧|很|非常|十分|相当|挺|特别)$/u.test(t.word))&&
      tail.slice(1,-1).some(t=>/^(?:很|非常|十分|相当|挺|特别)$/u.test(t.word))&&tail.at(-1).tag.startsWith("a")){
    if(/^(?:充裕|宽裕|充足)$/u.test(tail.at(-1).word))return "POSITIVE";
    if(/^(?:紧张|吃紧)$/u.test(tail.at(-1).word))return "NEGATIVE";
  }
  return aspectClause(tail);
}

function aspectProof(text,ts){
  if(text.length>120||aspectRisk.test(text))return null;
  const parts=[[]];
  for(const t of ts){
    if(/^[。！!.]+$/u.test(t.word)){if(t!==ts.at(-1))return null;continue;}
    if(/^[,，、;；]$/u.test(t.word)){parts.push([]);continue;}
    if(t.tag==="w")return null;
    parts.at(-1).push(t);
  }
  if(parts.length>6)return null;
  const labels=parts.map(aspectClause);
  return labels.length&&labels[0]&&labels.every(x=>x===labels[0])?labels[0]:null;
}

export function localQuantityFacts(text,nlp){
  const out=new Map();
  if(typeof text!=="string"||!text.isWellFormed()||text.length>2400||
      !hanlpStageUsable(nlp,"tokens")||!Array.isArray(nlp.tokens)||!nlp.tokens.length)return out;
  const spans=[];let cursor=0,cp=0;
  for(const row of nlp.tokens){
    if(!Array.isArray(row)||typeof row[0]!=="string"||!row[0]||!row[0].isWellFormed()||typeof row[1]!=="string")return new Map();
    const [word,tag]=row;
    const start=text.indexOf(word,cursor);
    if(start<0||text.slice(cursor,start).trim())return new Map();
    const startCp=cp+Array.from(text.slice(cursor,start)).length, endCp=startCp+Array.from(word).length;
    spans.push({word,tag,start:startCp,end:endCp});cursor=start+word.length;cp=endCp;
  }
  if(text.slice(cursor).trim())return new Map();
  let i=0;
  for(const s of sourceSentenceRanges(text)){
    const {start,end}=s,inside=[];
    while(i<spans.length&&spans[i].end<=start)i++;
    // A token straddling either boundary cannot prove an exact sentence.
    let j=i,cut=false;
    for(;j<spans.length&&spans[j].start<end;j++){
      const t=spans[j];
      if(t.start<start||t.end>end){cut=true;break;}
      if(!/^\s+$/u.test(t.word))inside.push(t);
    }
    i=j;
    if(cut||!inside.length||inside[0].start!==start||inside.at(-1).end!==end)continue;
    const proof=factTokens(s.itemText,inside);
    if(proof==="POSITIVE"||proof==="NEGATIVE")out.set(s.itemText,proof);
    else if(!risk.test(s.itemText)&&(proof||inventoryProof(s.itemText,inside)))out.set(s.itemText,"NEUTRAL");
    else if(inside.some(t=>t.tag==="m"&&number.test(t.word)) &&
        /(?:仅有|只有|只剩|才有|只收到|仅为|(?:有|存在|现有|共有)[^。！？?!，,；;]{0,20}(?:坏点|漏洞|缺陷|错误|错别字|破旧|劣质|很方便|故障)|^(?:新闻|媒体|报道)(?:称|报道|表示))/u.test(s.itemText))
      out.set(s.itemText,"REVIEW");
    else { const opinion=aspectProof(s.itemText,inside)??temporalAspectProof(s.itemText,inside); if(opinion)out.set(s.itemText,opinion); }
  }
  return out;
}
