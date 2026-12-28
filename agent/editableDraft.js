import {isDeepStrictEqual} from "node:util";
import {convertItems,hash,taskTypes,toRaw,validateRequest} from "./contract.js";
import {sourceSentenceRanges} from "./grounding.js";

export const reviewReasons = new Set(["missingSentence","conflictingLabels","unverifiedCandidate","unresolvedLayer","dependencyUnavailable"]);
const speech=new Set(["intent","sentiment"]);
// A transport/envelope failure is not evidence that an earlier source-
// grounded suggestion became false. Semantic, label and provider refusals
// deliberately stay outside this allowlist.
export const draftTransportFailures=new Set(["invalidProviderResponse","invalidJson","emptyCompletion",
  "incompleteCompletion","providerUnavailable","providerTimeout","providerHttpError",
  "providerAuthentication","providerRateLimited","cacheBusy","cacheUnavailable"]);
const key=({start,end})=>start+":"+end;
const exactKeys=(x,keys)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));

function sameItems(actual,expected,ids){
  // Rebuild every item, including nested role spans and dependent token IDs,
  // before accepting it. Generated item identities alone may differ.
  function normalize(value,seen) {
    if(value===null||typeof value!=="object")return value;
    if(Array.isArray(value))return value.map(x=>normalize(x,seen));
    const out=Object.create(null);
    for(const [k,v] of Object.entries(value)){
      if(k==="itemId"){
        if(typeof v!=="string"||!v||seen.has(v))throw Error("invalidIdentity");
        seen.add(v);continue;
      }
      out[k]=normalize(v,seen);
    }
    return out;
  }
  return isDeepStrictEqual(normalize(actual,ids),normalize(expected,new Set()));
}

export function unresolvedDraft(task,text,tokens=[]) {
  return {items:[],source:"manual",issues:sourceSentenceRanges(text).map(({start,end})=>({
    start,end,reason:task==="pos"&&!tokens.length?"dependencyUnavailable":speech.has(task)?"missingSentence":"unresolvedLayer",
  }))};
}

/** Original sentence coordinates are a finite, source-bound review register;
 * no caller can introduce a guessed character range or arbitrary explanation. */
export function exactReviewIssues(rows,sentences) {
  if(!Array.isArray(rows)||rows.length>sentences.length)return false;
  const known=new Set(sentences.map(key));let previous=-1;
  return rows.every(r=>exactKeys(r,["start","end","reason"])&&
    Number.isSafeInteger(r.start)&&Number.isSafeInteger(r.end)&&r.start>=previous&&
    known.has(key(r))&&reviewReasons.has(r.reason)&&(previous=r.end,true));
}

export function speechEditableDraft(task,text,review,conflicts) {
  if(!review?.items?.length){
    const empty=unresolvedDraft(task,text);
    empty.issues=empty.issues.map(r=>conflicts?.has(key(r))?{...r,reason:"conflictingLabels"}:r);
    return empty;
  }
  const issues=review.missing.map(r=>({...r,reason:conflicts?.has(key(r))?"conflictingLabels":"missingSentence"}));
  // If every individual row was recoverable but the whole-output contract was
  // rejected, preserve editable text without silently certifying that layer.
  return {items:structuredClone(review.items),source:review.source,issues:issues.length?issues:
    sourceSentenceRanges(text).map(({start,end})=>({start,end,reason:"unverifiedCandidate"}))};
}

function validTaskDraft(task,part,text,sentences,tokens,mode,ids){
  if(!exactKeys(part,["items","issues","source"])||!Array.isArray(part.items)||
      !["manual","local","model","hybrid"].includes(part.source)||
      mode==="local"&&!["manual","local"].includes(part.source)||
      (part.source==="manual")!==(part.items.length===0)||!part.issues.length||
      !exactReviewIssues(part.issues,sentences))return false;
  if(!part.items.length)
    return part.issues.length===sentences.length &&
      (!speech.has(task)||part.issues.every(x=>["missingSentence","conflictingLabels"].includes(x.reason)));
  if(task==="pos"&&!tokens.length)return false;
  const rebuilt=convertItems(task,toRaw(task,part.items,text,tokens),text,tokens);
  // Structural and dependency checks remain strict: an empty manual entry
  // may be edited later, but no invalid token or role reaches the draft.
  if(!sameItems(part.items,rebuilt,ids))return false;
  if(speech.has(task)){
    const known=new Set(sentences.map(key)),bySpan=new Set(),byIssue=new Map(part.issues.map(r=>[key(r),r.reason]));
    let end=-1;
    for(const item of part.items){
      if(item.spans.length!==1||item.spans[0].start<end)return false;
      const k=key(item.spans[0]);if(!known.has(k)||bySpan.has(k))return false;
      end=item.spans[0].end;bySpan.add(k);
    }
    for(const k of known){
      const issue=byIssue.get(k);
      if(bySpan.has(k)){if(issue&&issue!=="unverifiedCandidate")return false;}
      else if(!["missingSentence","conflictingLabels"].includes(issue))return false;
    }
  }
  return true;
}

export function exactEditableDraft(request,response){
  try{
    const draft=response.editableDraft,mode=request.mode;
    if(!["local","hybrid"].includes(mode)||response.execution?.mode!==mode||
        !exactKeys(draft,["revisionId","textHash","tasks"])||draft.revisionId!==request.revisionId||
        draft.textHash!==hash(request.text)||!draft.tasks||typeof draft.tasks!=="object"||Array.isArray(draft.tasks))return false;
    const {effectiveTasks}=validateRequest(request),failed=effectiveTasks.filter(k=>response.layers[k].status==="failed");
    const sentences=sourceSentenceRanges(request.text);
    if(!failed.length||!sentences.length||!exactKeys(draft.tasks,failed))return false;
    const tokens=response.layers.segmentation?.result?.items??draft.tasks.segmentation?.items??[];
    if(response.execution?.retainedEditableDraftLayers!==undefined){
      const retained=response.execution.retainedEditableDraftLayers;
      if(mode!=="hybrid"||!Array.isArray(retained)||!retained.length||new Set(retained).size!==retained.length||
          !retained.every(task=>failed.includes(task)&&draft.tasks[task]?.items?.length>0&&
            draftTransportFailures.has(response.layers[task].error?.code)&&
            response.layers[task].attempts?.length>=2))return false;
    }
    const ids=new Set();
    for(const task of taskTypes){
      const part=draft.tasks[task];if(!part)continue;
      if(!validTaskDraft(task,part,request.text,sentences,tokens,mode,ids))return false;
    }
    return true;
  }catch{return false;}
}
