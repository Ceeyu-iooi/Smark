import { isDeepStrictEqual } from "node:util";
import { manual } from "./agent.js";
import { requireValue, taskTypes, labels, positions } from "./contract.js";

// The original and the most stable, dense layers stay before volatile review data.
// Explicit token indices let the model reference a repeated word without counting.
export function attachmentFor(text,layers) {
  const tokens = layers.segmentation?.map(({itemText},i) => [i,itemText]);
  const tags = layers.pos?.map(({tokenIndex,label}) => [tokenIndex,label]);
  const rest = Object.fromEntries(Object.entries(layers).filter(([k]) => k !== "segmentation" && k !== "pos"));
  const attachment = {text,segmentation:tokens,pos:tags,layers:rest};
  return JSON.stringify(attachment, (_,v) => v && v !== attachment && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v);
}

export const reviewInstruction = [
  "核查原文、查询标注、纠错时，先简述结论，按需用 Markdown 表格展示证据、原标签、建议与理由。不在正文堆砌字段名、索引或 JSON。通用聊天无需标注数据。",
  "涉及标注时在结尾附唯一代码块，首行三个反引号加 smark，末行三个反引号，中间为 JSON。可核对的现有条目用 findings，能明确纠正时务必同时给出 changes，不能只写文字。只查询时不改。示例",
  '{"task":"pos","findings":[{"index":2,"note":"作谓语"}],"changes":[{"index":2,"word":"抵达","from":"NOUN","label":"VERB"}]}',
  "task 每次一个，范围 "+taskTypes.join("、")+"。index 是该层原数组的下标，从 0 开始。segmentation 是 [index,词]，pos 是 [index,标签]，其余层见 layers。findings 至多 24 条。仅列出改动，word 必须与原条目词面完全相同，改签写原标签 from 和新 label，删除写 remove:true，新增写 {add:完整条目}。不确定时只给 findings。",
  "新建整层、调整分词或段落边界时可用 items 代替 changes，必须完整覆盖并保留无关项。条目用 {itemText,occurrence,label}，逐字匹配，occurrence 为第几次出现，从 0 开始。分词、段落、关键词仅用 {itemText}，分词跳过空白、标点单列，段落拼接还原原文。词性用 {tokenIndex,label} 与已有分词逐个对应。",
  "errors 另有 suggestion 和 explanation。relations 另含 subject、object，值为 {itemText,occurrences:[0]}。events 另含 roles，键限 subject、object、time、location、cause、result，值为同类对象数组。固定标签如下",
  JSON.stringify(labels)
].join("\n");

function rowAt(layers,task,index) {
  const item = layers[task]?.[index];
  requireValue(Number.isInteger(index) && index >= 0 && item, "invalidReviewIndex");
  const word=task === "pos" ? layers.segmentation[index].itemText : item.itemText;
  requireValue(typeof word==="string" && (item.label==null||typeof item.label==="string"));
  return {item,word};
}

// Rebuild from validated evidence only. UI and snapshot must use identical token/role targets.
function editableRows(task, normalized, text) {
  const reference=entry=>{
    const starts=positions(text,entry.itemText);
    return {itemText:entry.itemText,occurrences:entry.spans.map(span=>starts.indexOf(span.start))};
  };
  return normalized.map(({itemText,spans,label,roles,subject,object,suggestion,explanation},index)=>{
    if(task==="pos")return {tokenIndex:index,label};
    if(task==="segmentation"||task==="keywords")return {itemText};
    const row={itemText,occurrence:positions(text,itemText).indexOf(spans[0].start)};
    if(label)row.label=label;
    if(task==="relations")Object.assign(row,{subject:reference(subject),object:reference(object)});
    if(task==="events")row.roles=Object.fromEntries(Object.entries(roles).map(([key,list])=>[key,list.map(reference)]));
    if(task==="errors")Object.assign(row,{suggestion,explanation});
    return row;
  });
}

/** Ground a free-form answer in the actual attachment. Never infer an edit from prose. */
export function evidenceFor(message, layers) {
  const terms = {
    segmentation:/分词|切词/, keywords:/关键词/, pos:/词性|词类|\bpos\b/i,
    ner:/实体|人名|机构|地名|金额|\bner\b/i, paragraphs:/分段|段落/,
    relations:/关系/, events:/事件/, sentiment:/情感/, intent:/意图/,
    semantic:/语义/, errors:/错别字|病句|纠错|错字/
  };
  const named = taskTypes.filter(task=>terms[task].test(message));
  if(!named.length && !/核对|检查|标注|校对|这篇|本文|原文/.test(message))return [];
  return (named.length ? named : taskTypes).filter(task=>Array.isArray(layers[task])).map(task=>{
    const list=layers[task];
    const quoted=list.filter((item,index)=>{
      const word=task==="pos"?layers.segmentation?.[index]?.itemText:item.itemText;
      return word && message.includes(word) && (word.length>1||message.includes("「"+word+"」"));
    });
    const counts=new Map();
    for(const item of quoted.length?quoted:list){
      if(typeof item.label==="string")counts.set(item.label,(counts.get(item.label)||0)+1);
    }
    return {task,total:list.length,matches:quoted.length,labels:[...counts].sort((a,b)=>b[1]-a[1]).slice(0,5)};
  });
}

/** Resolve against the exact attachment, before any removal can shift an index. */
export function review(envelope, data) {
  const {layers} = envelope;
  const {task,changes,findings} = data;
  requireValue(taskTypes.includes(task));
  const answer = {};
  if (findings) {
    requireValue(Array.isArray(findings) && findings.length <= 24);
    answer.findings = findings.map(({index,note}) => {
      const {item,word} = rowAt(layers,task,index);
      requireValue(typeof note === "string" && note.length <= 300);
      return {task,index,word,label:item.label,note};
    });
  }
  let items = data.items;
  if (changes?.length) {
    requireValue(items === undefined && Array.isArray(changes) && changes.length <= 200);
    items = [...(layers[task] || [])];
    const touched = new Set();
    for (const change of changes) {
      if (change.add) {
        requireValue(!("index" in change));
        items.push(change.add);
        continue;
      }
      const {index,word,from,label,remove} = change;
      const original = rowAt(layers,task,index);
      requireValue(!touched.has(index) && word === original.word && original.item.label === from);
      touched.add(index);
      if (remove === true) items[index] = null;
      else {
        requireValue(typeof from === "string" && typeof label === "string");
        items[index] = {...original.item,label};
      }
    }
    items = items.filter(Boolean);
  }
  if (items === undefined && answer.findings?.length) return answer;
  requireValue(Array.isArray(items));
  const proposed = {...layers,[task]:items};
  if (task === "segmentation") delete proposed.pos;
  const normalized = manual({...envelope,layers:proposed}).layers[task].result.items;
  if(task==="pos")requireValue(items.every((row,i)=>row.itemText==null||row.itemText===normalized[i].itemText));
  items = editableRows(task, normalized, envelope.text);
  if (isDeepStrictEqual(layers[task],items)) return {...answer,unchanged:task};
  return {...answer,task,items};
}
