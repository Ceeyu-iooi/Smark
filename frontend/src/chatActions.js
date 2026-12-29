import {taskNames} from "./api.js";
export const firstQuestion="核查纠错当前文本的标注结果并帮我修正";

export function nextQuestions(layers, chat) {
  const last=chat.at(-1), message=chat.at(-2)?.text||"";
  if(last?.view?.kind==="guide")return ["我的任务有哪些","本项目的前端和后端如何协作","打开模型设置"].filter(q=>q!==message);
  const focus=layers.ner?.find(row=>message.includes(row.itemText))||layers.ner?.[0];
  const keywords=layers.keywords||[];
  const topic=keywords.find(row=>message.includes(row.itemText))||keywords[0];
  const failed=last?.rejected || (last?.invalidReview ? Object.keys(layers) : []);
  const focused=failed.find(task=>message.includes(taskNames[task]))||failed[0]||"ner";
  const suggestions=[
    (last?.invalidReview||failed.length) && "只核查"+taskNames[focused]+"，逐项对照原文并修正",
    last?.view?.kind==="meaning" && "按段落列出主旨和支持它的原句",
    last?.proposal && "继续核对其他图层的标注，跳过已核查的"+[last.proposal,...last.proposal.additional||[]].map(row=>taskNames[row.task]).join("、"),
    last?.view?.kind==="graph" && "概括这些事件的起因和结果",
    /语义|主旨|概括/.test(message) && "用原文举例解释这篇文本的主旨",
    /词性|分词/.test(message) && "列出容易混淆的词性和对应原句",
    layers.semantic?.length && last?.view?.kind!=="meaning" && "查看语义标注",
    (layers.events?.length||layers.relations?.length) && "查看事件关系图",
    focus?.itemText && "核对「"+Array.from(focus.itemText).slice(0,16).join("")+"」的类别，修正误标",
    topic?.itemText && "概括「"+Array.from(topic.itemText).slice(0,16).join("")+"」在文中的作用",
    layers.segmentation?.length && "核对分词对应的词性并纠错",
    Object.keys(layers).length && "导出标注 JSON",
    "用三句话概括这篇文本","提取文中的命名实体","梳理段落语义"
  ].filter(text=>text&&text!==message);
  return chat.length?[...new Set([...suggestions.slice(0,2),Object.keys(layers).length&&last?.view?.kind!=="file"?"导出标注 JSON":firstQuestion])]:
    [firstQuestion,...suggestions.slice(0,2)];
}

export function usageSummary(lines) {
  const replies=lines.filter(row=>row.role==="assistant"&&!row.local);
  const total=key=>{
    const known=replies.filter(row=>Number.isSafeInteger(row.usage?.[key]));
    return known.length ? known.reduce((sum,row)=>sum+row.usage[key],0) : null;
  };
  const missing=replies.filter(row=>["input","output","cached"].some(key=>!Number.isSafeInteger(row.usage?.[key]))).length;
  return {input:total("input"),output:total("output"),cached:total("cached"),missing,remote:replies.length};
}
