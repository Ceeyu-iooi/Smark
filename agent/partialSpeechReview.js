/** Verified sentence candidates, never a successful automatic layer. */
import { labels, convertItems, hash, positions } from "./contract.js";
import { sourceSentenceRanges } from "./grounding.js";
import {checkSentenceGaps} from "./modelSentenceGaps.js";
import { indexValue } from "./modelOutput.js";

export const partialSpeechTasks = new Set(["intent","sentiment"]);
export function sentenceRanges(text) {
  const lookup=new Map();
  return sourceSentenceRanges(text).map(unit=>{
    if(!lookup.has(unit.itemText))lookup.set(unit.itemText,positions(text,unit.itemText));
    return {...unit,occurrence:lookup.get(unit.itemText).indexOf(unit.start)};
  });
}
const keyOf=({start,end})=>`${start}:${end}`;
const validLabel=(task,l)=>typeof l==="string" && labels[task].includes(l.trim().toUpperCase())?l.trim().toUpperCase():null;
const exactKeys=(value,keys)=>value && typeof value==="object" && !Array.isArray(value) &&
  Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k));

/** Incomplete anonymous positional arrays cannot be aligned. Only a full length
 * parallel vector, explicit sentence ID, or exact quoted occurrence is usable. */
export function modelPartialSpeech(task,payload,text) {
  if(!partialSpeechTasks.has(task)||!payload||typeof payload!=="object")return [];
  const units=sentenceRanges(text),byLiteral=new Map(),allPositions=new Map();
  for(const [i,u] of units.entries())byLiteral.set(JSON.stringify([u.itemText,u.occurrence]),i);
  const getLiteral=(word,ordinal)=>{
    if(typeof word!=="string"||!word)return null;
    if(!allPositions.has(word))allPositions.set(word,positions(text,word));
    const matches=allPositions.get(word);
    if(ordinal===undefined && matches.length===1)ordinal=0;
    ordinal=indexValue(ordinal);
    if(!Number.isSafeInteger(ordinal)||ordinal<0||ordinal>=matches.length)return null;
    return byLiteral.get(JSON.stringify([word,ordinal]))??null;
  };
  const named=[task+"Labels",task+"_labels",task].filter(k=>Object.hasOwn(payload,k));
  const maps=named.map(k=>{
    const value=payload[k],map=new Map(),conflicts=new Set();
    const add=(idx,val)=>{
      const tag=validLabel(task,val);
      if(!Number.isSafeInteger(idx)||idx<0||idx>=units.length)return;
      if(!tag){conflicts.add(idx);map.delete(idx);return;}
      if(conflicts.has(idx))return;
      if(map.has(idx)&&map.get(idx)!==tag){conflicts.add(idx);map.delete(idx);return;}
      map.set(idx,tag);
    };
    if(!value||typeof value!=="object")return map;
    const explicitNamed=k!==task;
    if(!Array.isArray(value)){
      // A named index map or ordinary index map without competing evidence.
      if(!explicitNamed&&Array.isArray(payload.evidence))return map;
      for(const [idx,tag] of Object.entries(value))add(indexValue(idx),tag);
      return map;
    }
    if(value.every(v=>typeof v==="string"||v===null)){
      if(value.length===units.length)value.forEach((v,i)=>add(i,v));
      return map;
    }
    for(const row of value){
      if(exactKeys(row,["index","label"])&&(explicitNamed||!Array.isArray(payload.evidence))){add(indexValue(row.index),row.label);continue;}
      if(!Array.isArray(row))continue;
      const [ref,b,c,d]=row,idx=indexValue(ref);
      if(row.length===4&&Number.isSafeInteger(idx)&&!Array.isArray(payload.evidence)&&units[idx]?.itemText===b&&units[idx].occurrence===indexValue(d)){
        add(idx,c);continue;
      }
      if(row.length!==2&&row.length!==3)continue;
      // A numeric literal in the text must never be reinterpreted as quoted ID.
      if(Number.isSafeInteger(idx)&&(explicitNamed||!Array.isArray(payload.evidence))&&
          (typeof ref==="number"||!text.includes(ref))){
        if(row.length===2||units[idx]?.occurrence===indexValue(c))add(idx,b);
        continue;
      }
      let word=ref;
      if(Number.isSafeInteger(idx)&&Array.isArray(payload.evidence))word=payload.evidence[idx];
      const literal=getLiteral(word,c);if(literal!==null)add(literal,b);
    }
    return map;
  });
  if(!maps.length)return [];
  // Multiple returned representations must independently agree. Do not fill
  // gaps by choosing whichever representation is more convenient.
  const raw=[...maps[0]].filter(([idx,label])=>maps.every(map=>map.get(idx)===label))
    .sort((a,b)=>a[0]-b[0]).map(([i,label])=>({itemText:units[i].itemText,occurrence:units[i].occurrence,label}));
  return convertItems(task,raw,text);
}

/** Merge complete chunks plus review-only rows from unsuccessful chunks. The
 * exact whole-document source sentence is the only accepted unit; chunk edges
 * and repeated substrings are never automatically shifted to another sentence.
 * Conflicting labels across attempts or sources abstain for that sentence. */
export function assemblePartialSpeech(task,text,remote,local,conflicts) {
  const units=sentenceRanges(text),byRange=new Map(units.map(u=>[keyOf(u),u]));
  const map=new Map(),blocked=new Set();
  for(const [source,items] of [["model",remote],["local",local]]){
    for(const item of items??[]){
      const span=item?.spans?.length===1&&item.spans[0],unit=span&&byRange.get(keyOf(span));
      if(!unit||unit.itemText!==item.itemText||span.surfaceText!==unit.itemText||!labels[task].includes(item.label))continue;
      const key=keyOf(span);if(blocked.has(key))continue;
      const old=map.get(key);
      if(old&&old.label!==item.label){map.delete(key);blocked.add(key);conflicts?.add(key);continue;}
      if(old)old.sources.add(source);else map.set(key,{label:item.label,sources:new Set([source])});
    }
  }
  const raw=[],missing=[],sources=new Set();
  for(const unit of units){
    const hit=map.get(keyOf(unit));
    if(!hit){missing.push({start:unit.start,end:unit.end});continue;}
    raw.push({itemText:unit.itemText,occurrence:unit.occurrence,label:hit.label});
    for(const source of hit.sources)sources.add(source);
  }
  if(!raw.length)return null;
  return {items:convertItems(task,raw,text),missing,source:sources.size>1?"hybrid":[...sources][0]};
}

// A failing pure-model chunk may contribute only independent tuples from
// one complete, ordered ID stream. A second representation, a shared evidence
// table or malformed indexing makes the whole stream unsuitable for review.
export function indexedSentenceReview(task,payload,text,conflicts) {
  const rows=payload?.[task];
  if(!partialSpeechTasks.has(task)||!Array.isArray(rows)||
      ["evidence",task+"Labels",task+"_labels"].some(k=>Object.hasOwn(payload,k)))return [];
  const units=sentenceRanges(text);
  if(rows.length!==units.length || !rows.every((row,i)=>Array.isArray(row)&&row.length===3&&
      row[0]===i&&Number.isSafeInteger(row[2])&&row[2]>=0&&labels[task].includes(row[1])))return [];
  if(conflicts && units.length<=128) for(const [i,,returned] of rows) {
    const {start,end,occurrence:expected,itemText}=units[i];
    if(expected!==returned && returned<positions(text,itemText).length)
      conflicts.push({start,end,expected,returned});
  }
  const raw=rows.flatMap(([i,label,occurrence])=>units[i].occurrence===occurrence
    ? [{itemText:units[i].itemText,label,occurrence}] : []);
  return raw.length ? convertItems(task,raw,text) : [];
}

// Keep this separate from editableDraft and the historical partialSpeechReview.
// No local inference, retry policy or cache writes occur here.
export function modelSentenceReview(request,layers,completed) {
  const tasks={};
  for(const task of partialSpeechTasks){
    if(layers[task]?.status!=="failed"||!request.tasks.includes(task))continue;
    const rows=[];
    for(const block of completed){
      const items=block.failures[task]?block.partialSpeechRows?.[task]:block.valid?.[task];
      for(const start of block.starts)for(const item of items??[]){
        const spans=item.spans.map(s=>({...s,start:s.start+start,end:s.end+start}));
        rows.push({...item,spans});
      }
    }
    if(!rows.length)continue;
    const review=assemblePartialSpeech(task,request.text,rows,[]);
    if(review?.missing.length)tasks[task]=review;
  }
  if(Object.keys(tasks).length)return {revisionId:request.revisionId,textHash:hash(request.text),tasks};
}

// Only explain a complete partition of independently established gaps.
// An unavailable provider, a truncated tuple stream, a split sentence or
// a superseded response is never described as a missing model field.
export function modelSentenceGaps(text,review,completed) {
  const out={};
  for(const [task,part] of Object.entries(review.tasks)){
    if(part.missing.length>128)continue;
    const gaps=[];
    for(const block of completed){
      const note=block.gapEvidence?.[task];
      if(!note || !block.failures[task])continue;
      for(const base of block.starts){
        const end=base+block.length;
        if(note.absent && block.failures[task]==="missingLayer"){
          for(const span of part.missing)if(span.start>=base && span.end<=end)
            gaps.push({...span,code:"missingField"});
        }else if(note.conflicts && block.failures[task]==="invalidEvidenceReference"){
          for(const row of note.conflicts)
            gaps.push({...row,start:base+row.start,end:base+row.end,code:"ordinalConflict",blockStart:base,blockEnd:end});
        }
      }
    }
    gaps.sort((a,b)=>a.start-b.start);
    if(checkSentenceGaps(text,part.missing,gaps,positions))out[task]=gaps;
  }
  return Object.keys(out).length?out:undefined;
}
export function exactPartialSpeechReview(request,response) {
  return ["local","hybrid"].includes(request?.mode) &&
    exactSentencePartition(request,response,response?.partialSpeechReview);
}
export function exactModelSentenceReview(request,response) {
  const gaps=response.execution?.modelSentenceGaps;
  return request?.mode==="model" && !response.editableDraft && !response.partialSpeechReview &&
    (gaps===undefined || (gaps && typeof gaps==="object" && !Array.isArray(gaps) && Object.keys(gaps).length>0 &&
      Object.entries(gaps).every(([k,v])=>partialSpeechTasks.has(k) &&
        checkSentenceGaps(request.text,response.modelSentenceReview?.tasks?.[k]?.missing,v,positions)))) &&
    exactSentencePartition(request,response,response?.modelSentenceReview) &&
    Object.values(response.modelSentenceReview.tasks).every(x=>x.source==="model"&&x.missing.length>0);
}
function exactSentencePartition(request,response,review) {
  if(response.execution?.mode!==request.mode||
      !exactKeys(review,["revisionId","textHash","tasks"])||review.revisionId!==request.revisionId||
      review.textHash!==hash(request.text)||!review.tasks||Array.isArray(review.tasks))return false;
  const units=sentenceRanges(request.text),ranges=new Map(units.map(u=>[keyOf(u),u]));
  const entries=Object.entries(review.tasks);if(!entries.length||entries.length>2||!units.length)return false;
  const ids=new Set();
  for(const [task,data] of entries){
    const layer=response.layers?.[task];
    if(!partialSpeechTasks.has(task)||!request.tasks.includes(task)||layer?.status!=="failed"||layer.result!==null||
        !exactKeys(data,["items","missing","source"])||!["local","model","hybrid"].includes(data.source)||
        request.mode==="local"&&data.source!=="local"||!Array.isArray(data.items)||!data.items.length||
        !Array.isArray(data.missing)||data.items.length+data.missing.length!==units.length)return false;
    const seen=new Set();let end=-1;
    for(const item of data.items){
      if(!exactKeys(item,["itemId","itemText","label","spans"])||typeof item.itemId!=="string"||!item.itemId||ids.has(item.itemId)||
          !labels[task].includes(item.label)||!Array.isArray(item.spans)||item.spans.length!==1)return false;
      const span=item.spans[0];if(!span||typeof span!=="object")return false;
      const key=keyOf(span),unit=ranges.get(key);
      if(!unit||!exactKeys(span,["start","end","surfaceText"])||!Number.isSafeInteger(span.start)||!Number.isSafeInteger(span.end)||
          span.start<end||seen.has(key)||item.itemText!==unit.itemText||span.surfaceText!==unit.itemText)return false;
      end=span.end;ids.add(item.itemId);seen.add(key);
    }
    end=-1;
    for(const span of data.missing){
      if(!exactKeys(span,["start","end"])||!Number.isSafeInteger(span.start)||!Number.isSafeInteger(span.end))return false;
      const key=keyOf(span);
      if(!ranges.has(key)||seen.has(key)||span.start<end)return false;
      end=span.end;seen.add(key);
    }
    if(seen.size!==units.length)return false;
  }
  return true;
}
