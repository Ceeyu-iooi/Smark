// Draft-only receipt: no writes to layers, no automatic success and no
// third-party calls. All displayed sentences retain their original positions.
import {sourceSentences} from "./grounding.js";
import {hash,positions} from "./contract.js";
import {isCaseRecord} from "./localRecord.js";
import {sentenceLabel,mentionsOpinion,localDirectSentimentLabel,localAttributedOpinion} from "./localSentiment.js";
import {localQuantityFacts} from "./localFactProof.js";
import {enrichLocalOpinion} from "./localOpinion.js";

export const localSentimentReviewSource="local-sentence-review";
const reviewLabels=new Set(["POSITIVE","NEGATIVE","NEUTRAL",null]);
export function sentimentReviewSpans(text){
  return sourceSentences(text).map(s=>{
    const start=positions(text,s.itemText)[s.occurrence];
    return {...s,start,end:start+Array.from(s.itemText).length};
  });
}
export function exactLocalSentimentReview(request,response){
  const review=response?.localSentimentReview;
  const layer=response?.layers?.sentiment;
  if(!review || Object.keys(review).length!==4 || review.source!==localSentimentReviewSource ||
      request?.mode!=="local" || response.execution?.mode!=="local" || response.execution.networkCalls!==0 ||
      !request.tasks?.includes("sentiment")||!response.effectiveTasks?.includes("sentiment")||
      layer?.status!=="failed"||layer.result!==null||layer.error?.code!=="localNoEvidence" ||
      typeof request.text!=="string"||Array.from(request.text).length>1200||
      review.revisionId!==request.revisionId||review.textHash!==response.textHash||review.textHash!==hash(request.text)||
      !Array.isArray(review.rows)||!review.rows.length||review.rows.length>20)return false;
  const spans=sentimentReviewSpans(request.text);
  return review.rows.length===spans.length&&review.rows.some(r=>r?.label!==null)&&
    review.rows.every((r,i)=>r&&Object.keys(r).length===5&&reviewLabels.has(r.label)&&
      r.itemText===spans[i].itemText&&r.occurrence===spans[i].occurrence&&r.start===spans[i].start&&r.end===spans[i].end);
}

// A failed receipt is already an uncertain document. Keep extra review
// suggestions conservative around ambiguous speaker ownership and ASCII
// periods used as sentence-like breaks (not decimal points).
function reviewSafeSentence(text){
  return !/(?:^|[,，;；]\s*)(?:他|她|他们|她们|同事|客户|顾客|老师|同学|对方)(?:平时|经常|一直|总是|也|还|都|很|非常|特别|十分|挺|真|真的){0,4}(?:满意|喜欢|高兴|开心|失望|不满|害怕|伤心|难过|愤怒|生气|感激|担心)/u.test(text)&&
    !/(?:^|[,，;；]\s*)(?:(?:我|他|她)的?)?(?:姐姐|妹妹|哥哥|弟弟|父亲|母亲|妻子|丈夫|朋友|同事|同学|老师|客户|顾客)(?:也|还|刚|曾|当时|之前)?(?:说(?:过|道)?(?!话|明|法|服)|表示|认为|提到|告诉)/u.test(text)&&
    !/(?:只是|不过|但是|可是|却).{0,14}(?:有些小|有点小|偏小|不够|太少|太贵|太小|不太好)/u.test(text)&&
    !/(?<![0-9])\.(?=[\p{Script=Han}A-Za-z])|[\p{Script=Han}A-Za-z]\.(?![0-9])/u.test(text);
}
// Review only independently grounded sentences, never inherit document
// polarity or label an unknown sentence neutral. Strong scope boundaries
// decline attributed/conditional/mixed or clipped review material.
function scopeSafe(text){
  return reviewSafeSentence(text)&&!mentionsOpinion(text)&&!localAttributedOpinion(text)&&
    !/假设|如果|假如|要是|假使|希望|计划|估计|可能|不知|似乎|好像|听说|据说|据称|宣称|声称|广告|示例|例句|引述|转述|所谓|写着|写道|评价率|满意度|但是|然而|却|不过|可惜|尽管|虽然|反而|(?:^|[,，;；])\s*(?:但(?!凡|愿)|而(?!且))|[？?]/u.test(text);
}
function directReview(text){
  if(!scopeSafe(text))return null;
  const label=localDirectSentimentLabel(text);
  if(label==="NEUTRAL"){
    // A complete simple declarative action, not a neutral default for an
    // unrecognized experience or a statistic modified by an opinion.
    if(sentenceLabel(text)===null)return label;
    return /^(?:会议|活动|课程|项目|软件|系统|文件|材料|登记表|通知|考试|列车)(?:已经|今日|今天|昨日|昨天|刚刚|将于)?(?:召开|举行|开始|结束|完成|启动|更新|发布|提交|上传|开放|到达|出发|登记)[。！!]?$/u.test(text)?label:null;
  }
  if(label==="POSITIVE"||label==="NEGATIVE"){
    // Independent single-clause evaluation only; a quote/spoken assertion may
    // not be mistaken for the author. Keep direct factual claims out.
    if(/[,，;；:：]/u.test(text)||/报告|调查|统计|显示|记录|制度|条款|评价|\d|百分之/u.test(text))return null;
    if(!/喜欢|满意|失望|讨厌|高兴|开心|糟糕|不错|出色|(?:很|太|真|非常|特别|十分|挺|相当)(?:好|差|棒|赞|慢|贵|方便|舒适|难用|难吃|难喝|专业|满意|失望)/u.test(text))return null;
    return label;
  }
  return null;
}
export async function makeLocalSentimentReview(request,response,evidence,{analyze}={}){
  const text=request?.text,layer=response?.layers?.sentiment;
  if(request?.mode!=="local"||response?.execution?.mode!=="local"||
      !request?.tasks?.includes("sentiment")||layer?.status!=="failed"||layer.result!==null||
      layer.error?.code!=="localNoEvidence"||typeof text!=="string"||!text.isWellFormed()||
      Array.from(text).length>1200||isCaseRecord(text)||/[“”‘’「」『』《》"\x60]/u.test(text))return null;
  const spans=sentimentReviewSpans(text);
  if(!spans.length||spans.length>20)return null;
  const labels=new Map(), budget=new Map(), facts=localQuantityFacts(text,evidence);
  const bounded=async(fragment,kind)=>{
    if(budget.has(fragment))return budget.get(fragment);
    if(budget.size>=6)return null;
    let value=null;try{value=await analyze(fragment,kind)}catch{}
    budget.set(fragment,value);return value;
  };
  for(const {itemText} of spans){
    if(labels.has(itemText))continue;
    const fact=facts.get(itemText);
    let label=fact==="REVIEW"?null:directReview(itemText);
    if(scopeSafe(itemText)&&fact&&fact!=="REVIEW"&&(!label||label==="NEUTRAL"))label=fact;
    if(fact!=="REVIEW"&&!label&&typeof analyze==="function"&&scopeSafe(itemText)&&sentenceLabel(itemText)===null){
      const single=await enrichLocalOpinion({...request,text:itemText,tasks:["sentiment"]},null,null,bounded);
      const guess=single?.opinions?.get(itemText);
      if(guess==="POSITIVE"||guess==="NEGATIVE")label=guess;
    }
    labels.set(itemText,label);
  }
  if(![...labels.values()].some(label=>label!==null))return null;
  const review={source:localSentimentReviewSource,revisionId:request.revisionId,textHash:hash(text),
    rows:spans.map(span=>({...span,label:labels.get(span.itemText)}))};
  return exactLocalSentimentReview(request,{...response,localSentimentReview:review})?review:null;
}
