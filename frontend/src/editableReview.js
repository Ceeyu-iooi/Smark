import { entityNames, posNames, taskNames } from "./api.js";
import { sourcePositions } from "./annotationPresentation.js";
import { rawFromLayers, parseWords } from "./manualDraft.js";
import { partialSpeechReviews, speechDraftItems } from "./partialSpeech.js";

export const layerLabels = {
  ner: Object.keys(entityNames), pos: Object.keys(posNames),
  intent: ["INFORM", "REQUEST", "QUESTION", "COMMAND", "PROMISE", "OTHER"],
  sentiment: ["POSITIVE", "NEGATIVE", "NEUTRAL"], semantic: ["TOPIC", "LIST_ITEM", "EXPLANATION", "CONCLUSION", "OTHER"],
  errors: ["GRAMMAR", "WORD_CHOICE", "TYPO", "PUNCTUATION"]
};
export const issueNames = {
  missingSentence:"缺少标注", conflictingLabels:"标签存在分歧", unverifiedCandidate:"候选尚待核对",
  unresolvedLayer:"本层需人工核对", dependencyUnavailable:"依赖图层未完成",
};
export const roleNames={subject:"主体",object:"客体",time:"时间",location:"地点",cause:"原因",result:"结果"};
export function sentenceRanges(text) {
  const result=[];let from=0,cursor=0;
  function append(end){
    const piece=text.slice(from,end),word=piece.trim();
    if(word) {
      const start=cursor+Array.from(piece.slice(0,piece.length-piece.trimStart().length)).length;
      result.push({start,end:start+Array.from(word).length});
    }
    cursor+=Array.from(piece).length;from=end;
  }
  for(const m of text.matchAll(/[。！？!?\r\n]+[”’」』]*/gu))append(m.index+m[0].length);
  append(text.length);
  return result;
}
const own=(o,k)=>Object.hasOwn(o||{},k);
function exactRange(span,chars) {
  return span && Number.isSafeInteger(span.start) && Number.isSafeInteger(span.end) && span.start>=0 &&
    span.end>span.start && span.end<=chars.length;
}
function checkedIssues(issues,text,saved=false) {
  const chars=Array.from(text),allowed=new Set(sentenceRanges(text).map(r=>r.start+":"+r.end));
  const seen=new Set();
  if(!Array.isArray(issues)||!issues.length||issues.length>5*chars.length)return null;
  const result=[];
  for(const issue of issues){
    const key=issue?.start+":"+issue?.end+":"+issue?.reason;
    if(!exactRange(issue,chars)||!own(issueNames,issue.reason)||
       (!allowed.has(issue.start+":"+issue.end)&&!(issue.start===0&&issue.end===chars.length))||
       seen.has(key)||(saved&&typeof issue.reviewed!=="boolean"))return null;
    seen.add(key);result.push({start:issue.start,end:issue.end,reason:issue.reason,reviewed:saved?issue.reviewed:false});
  }
  return result;
}
function checkedItems(task,items,text) {
  if(!Array.isArray(items)||items.length>20000)return false;
  const chars=Array.from(text),ids=new Set(),cache=new Map();
  const grounded=(item,keyword=false)=>{
    if(!item||typeof item.itemText!=="string"||!item.itemText.trim()||!Array.isArray(item.spans)||!item.spans.length||
       (!keyword&&item.spans.length!==1))return false;
    const length=Array.from(item.itemText).length;
    if(!cache.has(item.itemText))cache.set(item.itemText,sourcePositions(text,item.itemText));
    const starts=cache.get(item.itemText);
    return (!keyword||starts.length===item.spans.length)&&item.spans.every((span,i)=>
      exactRange(span,chars)&&span.end-span.start===length&&span.surfaceText===item.itemText&&
      (keyword?starts[i]===span.start:starts.includes(span.start)));
  };
  const role=item=>item&&Array.isArray(item.spans)&&item.spans.length>0&&new Set(item.spans.map(s=>s.start)).size===item.spans.length&&
    item.spans.every(span=>grounded({...item,spans:[span]}));
  if(task==="keywords"&&items.length>10)return false;
  if(!items.every(item=>{
    // Paragraphs may consist only of whitespace but must be exact slices.
    if(task==="paragraphs"){
      if(typeof item?.itemText!=="string"||!item.itemText.length||item.spans?.length!==1||!exactRange(item.spans[0],chars)||
      chars.slice(item.spans[0].start,item.spans[0].end).join("")!==item.itemText||item.spans[0].surfaceText!==item.itemText)return false;
    }else if(!grounded(item,task==="keywords"))return false;
    if(typeof item.itemId!=="string"||!item.itemId||ids.has(item.itemId))return false;
    ids.add(item.itemId);
    if(own(layerLabels,task)&&!layerLabels[task].includes(item.label))return false;
    if(["relations","events"].includes(task)&&(typeof item.label!=="string"||!item.label.length||item.label.length>80))return false;
    if(task==="relations"&&(!role(item.subject)||!role(item.object)))return false;
    if(task==="events"&&(!item.roles||typeof item.roles!=="object"||Array.isArray(item.roles)||
      Object.entries(item.roles).some(([key,entries])=>!own(roleNames,key)||!Array.isArray(entries)||entries.length>20||!entries.every(role))))return false;
    return task!=="errors"||(typeof item.suggestion==="string"&&item.suggestion.length<=1000&&typeof item.explanation==="string"&&item.explanation.length<=1000);
  }))return false;
  if(["sentiment","intent","semantic"].includes(task)){
    const sorted=items.map(x=>x.spans[0]).sort((a,b)=>a.start-b.start);
    if(sorted.some((s,i)=>i&&s.start<sorted[i-1].end))return false;
  }
  return true;
}

export function draftFromReceipt(doc,job,{historical=false,canAnnotate=true}={}) {
  if(!doc?.revision||doc.archived||historical||!canAnnotate||!job||!["failed","partialFailure"].includes(job.state))return null;
  const q=job.request,r=job.response,n=r?.editableDraft,rev=doc.currentRevisionId,text=doc.revision.textBody,hash=doc.revision.textHash;
  if(!r||!q||job.documentId!==doc.id||job.revisionId!==rev||q.revisionId!==rev||r.revisionId!==rev||
      !q.requestId||q.requestId!==r.requestId||q.text!==text||typeof hash!=="string"||!hash||r.textHash!==hash||
      r.textLength!==Array.from(text).length||!Array.isArray(q.tasks)||
      !["local","hybrid","model"].includes(q.mode)||q.mode!==r.execution?.mode||
      (q.mode==="local"&&r.execution.networkCalls!==0))return null;
  const restored=reviewFromSnapshot(doc);
  if(restored?.sourceJobId===job.id)return null; // already published; do not re-import or reset explicit review decisions
  if(!n){
    // PR121 receipts are immutable, exact-source sentence partitions. Derive
    // the same reviewed=false issue records without re-running inference.
    const legacy=partialSpeechReviews(doc,job,{historical,canAnnotate}),tasks={},raw={};
    for(const [task,review] of Object.entries(legacy)){
      const gaps=review.rows.filter(row=>row.label===null);
      tasks[task]={issues:(gaps.length?gaps:review.rows).map(row=>({start:row.start,end:row.end,
        reason:gaps.length?"missingSentence":"unverifiedCandidate",reviewed:false}))};
      raw[task]=speechDraftItems(review);
    }
    return Object.keys(tasks).length?{reviewState:{revisionId:rev,textHash:hash,sourceJobId:job.id,tasks},raw}:null;
  }
  if(n.textHash!==hash||n.revisionId!==rev||!n.tasks||typeof n.tasks!=="object"||Array.isArray(n.tasks))return null;
  const requested=new Set(q.tasks);
  if(requested.has("pos"))requested.add("segmentation");
  const tasks={},raw={};
  for(const [task,entry] of Object.entries(n.tasks)){
    if(!own(taskNames,task)||!requested.has(task)||r.layers?.[task]?.status!=="failed"||r.layers[task].result!==null||
      !entry||!["local","hybrid","model","manual"].includes(entry.source)||(q.mode==="local"&&!["local","manual"].includes(entry.source)))return null;
    const issues=checkedIssues(entry.issues,text);
    if(!issues)return null;
    const items=checkedItems(task,entry.items,text)?entry.items:[];
    // Never trust a malformed candidate. Keep the validated issues so that
    // the user can still annotate the original sentence themselves.
    const converted=rawFromLayers({[task]:{status:"success",result:{items}}},text)[task];
    raw[task]=converted;tasks[task]={issues};
  }
  return Object.keys(tasks).length?{reviewState:{revisionId:rev,textHash:hash,sourceJobId:job.id,tasks},raw}:null;
}

export function reviewFromSnapshot(doc,snapshot=doc?.snapshot){
  const s=snapshot?.reviewState,r=doc?.revision;
  if(!s||!r||s.revisionId!==r.id||s.textHash!==r.textHash||!s.sourceJobId||typeof s.tasks!=="object"||Array.isArray(s.tasks))return null;
  const tasks={};
  for(const [task,entry] of Object.entries(s.tasks||{})){
    const issues=checkedIssues(entry?.issues,r.textBody,true);
    if(!own(taskNames,task)||!issues)return null;
    tasks[task]={issues};
  }
  return Object.keys(tasks).length?{revisionId:s.revisionId,textHash:s.textHash,sourceJobId:s.sourceJobId,tasks}:null;
}

export function mergeCandidateDraft(doc,job,draft){
  const text=doc.revision.textBody;
  const base=rawFromLayers(doc.snapshot?.layers||{},text),fresh=rawFromLayers(job.response.layers,text);
  for(const [task,rows] of Object.entries(fresh)){
    if(!own(base,task)) {
      // A manually saved segmentation controls the corresponding POS rows.
      if(task==="pos"&&own(base,"segmentation")&&JSON.stringify(base.segmentation)!==JSON.stringify(fresh.segmentation))continue;
      base[task]=rows;
    }
  }
  for(const [task,rows] of Object.entries(draft.raw)){
    if(own(base,task))continue;
    if(task==="pos"&&rows.length!==base.segmentation?.length)continue;
    base[task]=rows;
  }
  return base;
}

export function publishableLayers(layers,text,reviewState){
  const out={...layers},omitted=[];
  function omit(task){if(own(out,task)){delete out[task];omitted.push(task);}}
  if(out.segmentation){
    const checked=parseWords(text,out.segmentation.map(row=>row.itemText).join("\n"));
    if(checked.error)omit("segmentation");else out.segmentation=checked.words;
  }
  if(out.pos&&(!out.segmentation||out.pos.length!==out.segmentation.length||
      out.pos.some((row,i)=>row.tokenIndex!==i||!layerLabels.pos.includes(row.label))))omit("pos");
  if(out.paragraphs&&(!out.paragraphs.length||out.paragraphs.some(row=>!row.itemText)||out.paragraphs.map(row=>row.itemText).join("")!==text))omit("paragraphs");
  for(const [task,entry] of Object.entries(reviewState?.tasks||{})){
    if(out[task]?.length===0&&(entry.issues.some(i=>!i.reviewed)||["sentiment","intent","semantic"].includes(task)))omit(task);
  }
  return {layers:out,omitted};
}

export function sourceSelection(text,start,end){
  const chars=Array.from(text);
  if(!exactRange({start,end},chars))return null;
  const itemText=chars.slice(start,end).join("");
  if(!itemText.trim())return null;
  return {itemText,occurrence:sourcePositions(text,itemText).indexOf(start)};
}
