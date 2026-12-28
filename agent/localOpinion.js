import { smarkEnv } from "./env.js";
import {mentionsOpinion,sentenceLabel,localDirectSentimentLabel,localAttributedOpinion} from "./localSentiment.js";
import {personalOpinion} from "./localExperience.js";
import {sourceSentences} from "./grounding.js";
import {isCaseRecord} from "./localRecord.js";
import {localQuantityFacts} from "./localFactProof.js";
import {localAnalysis} from "./uieHints.js";

// Binary UIE is unsafe on neutral descriptions. Only a single, explicitly
// evaluative utterance can be assisted, never a question or reported speech.
const blocker = /[“”‘’「」『』《》"'?？:：;；\r\n]|吗|么[。！!]*$|据说|认为|表示|听说|反讽|可真|呵呵|所谓|虽然|不过|但是|然而|却|既.+又|一边.+一边|如果|假如|希望|建议|是否|也许|可能|不一定|并不是不|不是不|好评率|差评率|满意度|占比|比例|调查|评价为|请|要求|禁止|通知|判决|合同约定|显示|报告|统计|指标|已经|完成|登记|记录|超出|超过|低于|高于|百分之|[％%]/u;
const cue = /质量|口味|味道|态度|服务|体验|效率|性价比|配送|物流|包装|口感|分量|速度|客服|售后|画质|续航|性能|操作|界面|音质|环境|做工|效果|价格|好吃|难吃|好用|难用|好喝|难喝|好看|难看|好评|差评|不错|满意|失望|喜欢|讨厌|给力|给个赞|太[慢差烂贵卡咸辣甜酸油硬少冷软糟]|真[香棒赞差]/u;
const positive = /好吃|好喝|好用|好看|不错|满意|喜欢|很快|真快|很香|优秀|很棒|很赞|完美|给力|好评|实惠|划算|特别好|[非常太很真挺]好/u;
const negative = /糟糕|难吃|难喝|难看|难用|不好|不快|不行|不满意|不喜欢|失望|讨厌|太[慢差烂贵卡咸辣甜酸油硬少冷软糟]|很[慢差烂]|差评|恶心|真差|一般般/u;
const degree = /太|非常|很|真|超级|特别|不太|不够|有点|比较|极了|极其|挺|太过|实在/u;

// A service noun alone is never evidence of polarity. Separate evaluation
// predicates from ordinary status reports and mentioned / hypothetical claims.
const experience = /配送|送餐|外卖|送(?:来|到|货|的|得|了)|快递|物流|骑手|送货|客服|商家|包装|订单|餐厅|饭菜|服务|态度|分量|份量|口感|味道|质量|性价比|价格|体验|售后|屏幕|音质|续航|操作|软件|系统|界面|网站|电影|剧情|演技|环境|卫生|酒店|房间|商品|产品|课程|老师|讲解|效率|用户体验|做工/u;
const specificNegative = /(?:太|非常|特别|真|很|实在|有点|比较|超级|极其|真是)(?:难吃|难喝|难用|难看|糟糕|失望|敷衍|恶心|垃圾|离谱|差|慢|烂|咸|油|腻|贵|少|硬|脏|吵|卡|坑|冷|凉)|不(?:怎么|太|大|够)?(?:好吃|好喝|好用|好看|好评|划算|新鲜|卫生|干净|满意|推荐|值|喜欢)|差劲|差评|难以下咽|难吃|难喝|难用|难看|糟透|臭了|馊了|洒了|漏了|凉透|吃坏|拉肚子|再也不|不会再|没法吃|根本没法|无法忍受|受不了|踩雷|货不对板|严重超时/u;
const specificPositive = /(?:太|非常|特别|真|很|超级|相当|十分|挺|蛮|超)(?:好吃|好喝|好用|好看|满意|好|棒|赞|快|准时|及时|实惠|划算|热情|周到|贴心|清楚|流畅|方便|新鲜|干净|专业|细心|给力|耐心|喜欢)|好吃|好喝|好用|好看|好评|点赞|物美价廉|性价比高|物超所值|值得推荐|值得购买|还会再|下次还|一如既往的好|不错|满意|喜欢|感谢|谢谢|辛苦了/u;
const narrative = /难道|怎么会|以为|据称|听闻|有人说|表示|反馈称|声称|提到|说过|原话|评价内容|这个词|例句|范例|示例|演示|测试用例|定义|指标|反话|明明|哪有|不是不|并非不|说不上|不一定|不代表|避免|禁止|要求|比例|概率|满意率|不满意率|率为|百分之|[％%]/u;
function experienceGate(text) {
  if (narrative.test(text)) return null;
  const negativeCue=specificNegative.test(text);
  const positiveCue=specificPositive.test(text.replace(specificNegative,""));
  if (negativeCue && positiveCue) return null;
  if (negativeCue || positiveCue) {
    if (!experience.test(text) && !/吃|喝|买|用|差评|好评|再也不|一下单|下次还|点赞|物美价廉|一如既往/u.test(text)) return null;
    if (positiveCue && /[没不未]|毫无|并非/u.test(text.replace(/不错/gu,""))) return null;
    return negativeCue?"NEGATIVE":"POSITIVE";
  }
  if (/等了.{1,12}(?:才|还没|也没)|(?:分钟|小时|天)了?(?:才到|才来|才送|还没|都没)|再也不(?:来|去|买|吃|点|订|用)|(?:没法|无法|根本不能)(?:吃|喝|使用)|(?:不再|不会再)(?:购买|光顾|点|订|吃)|难吃死了|难喝死了|非常失望|彻底失望|无语了|实在太差|太离谱了|简直是灾难|强烈推荐|值得回购|物超所值/u.test(text))
    return "UNSURE";
  if (experience.test(text) && /迟到|等了|才送|没送|送错|少送|漏送|超时|推迟|催了|没人接|没人管|不接电话|一直等|忘了放|不能用|闪退|卡顿|不如|有点|不够|一般般|太.{1,4}了/u.test(text))
    return "UNSURE";
  return null;
}

export function opinionGate(text) {
  if (typeof text!=="string" || !text.trim() || !text.isWellFormed() || Array.from(text).length>80 ||
      isCaseRecord(text) || blocker.test(text) || narrative.test(text) || mentionsOpinion(text) || localAttributedOpinion(text) ||
      /假设|若是|倘若|万一|假定|假使|声称|他(?:们)?说|她(?:们)?说|据报道|举例|案例|教程|说明书/u.test(text) ||
      localDirectSentimentLabel(text)) return null;
  const sentences=sourceSentences(text);
  if (sentences.length!==1 || sentences[0].itemText!==text) return null;
  const neg=negative.test(text), pos=positive.test(text.replace(/不(?:喜欢|满意|好[吃喝用看]?)/gu,""));
  if (neg && pos) return null;
  if (cue.test(text) && (neg || pos || degree.test(text)))
    return neg?"NEGATIVE":pos?"POSITIVE":"UNSURE";
  return experienceGate(text) ?? personalOpinion(text);
}

export async function enrichLocalOpinion(request,nlp,previous,analyze=localAnalysis) {
  if (request.mode!=="local" || smarkEnv("DUAL_NLP")!=="1" ||
      smarkEnv("UIE_HINTS")!=="1" || !request.tasks?.includes("sentiment") ||
      previous?.layers?.sentiment?.status==="success") return nlp;
  const text=request.text;
  if(typeof text!=="string" || !text.isWellFormed() || Array.from(text).length>1200 ||
      isCaseRecord(text) || /[“”‘’「」『』《》"\x60]/u.test(text))return nlp;
  const sentences=sourceSentences(text);
  if (!sentences.length || sentences.length>20) return nlp;
  const pending=new Map(), facts=localQuantityFacts(text,nlp);
  for(const {itemText} of sentences) {
    const direct=localDirectSentimentLabel(itemText),fact=facts.get(itemText);
    if(fact==="REVIEW"&&(!direct||direct==="NEUTRAL"))return nlp;
    if(direct||fact&&fact!=="REVIEW"&&!localAttributedOpinion(itemText)&&!mentionsOpinion(itemText))continue;
    const gate=opinionGate(itemText);
    if (!gate) return nlp;
    pending.set(itemText,gate);
  }
  if (!pending.size || pending.size>(sentences.length>6 || text.length>480 ? 6 : 3)) return nlp;
  const answers=new Map(), start=performance.now();
  for(const [itemText,gate] of pending) {
    if(performance.now()-start>1950)return nlp;
    let response;
    try { response=await analyze(itemText,"opinion"); } catch { return nlp; }
    if (!Array.isArray(response?.opinion)) return nlp;
    const [label,p]=response.opinion;
    if (!["POSITIVE","NEGATIVE"].includes(label) || !Number.isFinite(p) || p>1 ||
        p<(gate==="UNSURE" ? .96 : .85) || gate!=="UNSURE" && gate!==label) return nlp;
    answers.set(itemText,label);
  }
  return {...nlp,opinions:answers};
}
