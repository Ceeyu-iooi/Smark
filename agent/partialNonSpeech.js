/** Review-only structural candidates. Never use these to mark a failed layer as successful. */
import {convertItems,toRaw,labels,positions} from "./contract.js";
import {sourceSentenceRanges} from "./grounding.js";
import {isDeepStrictEqual} from "node:util";
import {convertAssertions} from "./assertionEvidence.js";
export const nonSpeechTasks=new Set(["ner","relations","events","semantic","errors","keywords","segmentation","pos","paragraphs"]);
const dependencyError=reason=>["dependencyFailed","posDependencyMismatch","incompatibleRetry"].includes(reason);
const whole=new Set(["segmentation","pos","paragraphs"]);
const assertions=new Set(["relations","events"]);
const ordered=new Set(["semantic","errors","ner"]);
const index=x=>typeof x==="string"&&/^(0|[1-9]\d*)$/.test(x)?Number(x):x;
const aliases=new Map([["主题","TOPIC"],["列举分点","LIST_ITEM"],["说明","EXPLANATION"],["总结","CONCLUSION"],["其他","OTHER"],["LIST-ITEM","LIST_ITEM"],["LIST ITEM","LIST_ITEM"],["LISTITEM","LIST_ITEM"]]);
const ranges=item=>item.spans??[];
const fingerprint=(item)=>JSON.stringify([item.itemText,item.label,item.spans,item.suggestion,item.explanation,
  item.subject&&[item.subject.itemText,item.subject.spans],
  item.object&&[item.object.itemText,item.object.spans],
  item.roles&&Object.entries(item.roles).sort().map(([r,v])=>[r,v.map(x=>[x.itemText,x.spans])])]);
const overlap=(a,b)=>ranges(a).some(x=>ranges(b).some(y=>x.start<y.end&&y.start<x.end));
const exact=(a,b)=>isDeepStrictEqual(a.spans,b.spans)&&a.itemText===b.itemText;

/** Named explicit semantic indices only; positional lists require full length.
 * Repeated/mirrored outputs must agree, and protected numeric units stay intact. */
export function modelPartialSemantic(payload,text,units) {
  const keys=["semantic","semanticLabels","semantic_labels"].filter(k=>Object.hasOwn(payload,k));
  if(!keys.length||!units?.length)return [];
  const maps=keys.map(k=>{
    const map=new Map(),blocked=new Set(),value=payload[k];
    const add=(i,x)=>{
      i=index(i); if(!Number.isSafeInteger(i)||i<0||i>=units.length||blocked.has(i))return;
      const tag=typeof x==="string"?x.trim().toUpperCase():"",label=aliases.get(tag)??tag;
      if(!labels.semantic.includes(label)||map.has(i)&&map.get(i)!==label){map.delete(i);blocked.add(i);return;}
      map.set(i,label);
    };
    if(Array.isArray(value)) {
      if(value.every(x=>typeof x==="string"||x===null)){
        if(value.length===units.length)value.forEach((v,i)=>add(i,v));
      }else for(const row of value){
        if(!Array.isArray(row)||row.length!==2||Array.isArray(payload.evidence)&&k==="semantic")continue;
        if(typeof row[0]==="string"&&text.includes(row[0]))continue;
        add(row[0],row[1]);
      }
    }else if(value&&typeof value==="object"&&!(k==="semantic"&&Array.isArray(payload.evidence))){
      for(const [i,label] of Object.entries(value))add(i,label);
    }
    return map;
  });
  return convertItems("semantic",[...maps[0]].filter(([i,l])=>maps.every(m=>m.get(i)===l))
    .sort(([a],[b])=>a-b).map(([i,label])=>({...units[i],label})),text);
}

/** Rebuild each row against full source and require its exact coordinates.
 * Keywords are deliberately the only exception: term review covers all exact
 * occurrences; its rank/order is freshly reconstructed across chunks. */
export function assembleNonSpeechDraft(task,text,{remote=[],local=[],tokens=[],reason="unresolvedLayer",judgment=null}={}){
  if(!nonSpeechTasks.has(task))return null;
  const units=sourceSentenceRanges(text);
  const issues=units.map(({start,end})=>({start,end,reason:task==="pos"&&!tokens.length||dependencyError(reason)?"dependencyUnavailable":"unresolvedLayer"}));
  if(whole.has(task)){
    for(const [source,list] of [["local",local],["model",remote]]){
      if(!list.length)continue;
      try{
        const items=convertItems(task,toRaw(task,list,text,tokens),text,tokens);
        if(items.length===list.length&&items.every((x,i)=>exact(x,list[i])))return {items,issues,source};
      }catch{/* No partial tokens or POS: the manual contract requires full dependencies. */}
    }
    return {items:[],issues,source:"manual"};
  }
  const valid=(list,source)=>{
    const out=[];
    for(const row of list.slice(0,512)){
      try{
        const raws=toRaw(task,[row],text,tokens);
        if(task==="errors"&&(raws[0].suggestion===raws[0].itemText||raws[0].label!=="PUNCTUATION"&&raws[0].suggestion.replace(/\s+/gu,"")===raws[0].itemText.replace(/\s+/gu,"")))continue;
        let items=assertions.has(task)?convertAssertions(task,raws,text).items:convertItems(task,raws,text,tokens);
        if(items.length!==1||task!=="keywords"&&(fingerprint(items[0])!==fingerprint(row)))continue;
        // In court text, retain only a model row that also survives the
        // document-wide judicial check unchanged; local-only evidence may be
        // independently admitted by its own complete analyzer.
        if(assertions.has(task)&&judgment&&source==="model"){
          const key=fingerprint(items[0]);
          if(!judgment(task,items).some(x=>fingerprint(x)===key))continue;
        }
        const item=items[0];
        if(!out.some(x=>fingerprint(x)===fingerprint(item)))out.push(item);
      }catch{/* Unknown label/occurrence/role stays in the manual review gap. */}
    }
    return out;
  };
  const l=valid(local,"local"),r=valid(remote,"model");
  const clashes=(a,b)=>{
    if(task==="keywords")return a.itemText===b.itemText;
    if(task==="ner")return exact(a,b);
    if(task==="relations")return exact(a,b)&&isDeepStrictEqual(a.subject?.spans,b.subject?.spans)&&isDeepStrictEqual(a.object?.spans,b.object?.spans);
    if(task==="events")return exact(a,b)&&isDeepStrictEqual(a.roles,b.roles);
    return ordered.has(task)&&overlap(a,b);
  };
  // A failed layer has uncertainty even when some exact candidates exist.
  // Preserve independent local suggestions first. Never allow a conflicting
  // remote label, role or replacement to displace one. If two remote rows
  // conflict on the same source, leave that range for a human.
  const remoteOnly=r.filter((a,i)=>!l.some(b=>clashes(a,b))&&
    !r.some((b,j)=>i!==j&&clashes(a,b)&&fingerprint(a)!==fingerprint(b)));
  let rows=[...l,...remoteOnly];
  if(task==="keywords")rows=rows.slice(0,10);
  else rows.sort((a,b)=>a.spans[0].start-b.spans[0].start || a.spans[0].end-b.spans[0].end);
  let items=[];
  try{items=convertItems(task,toRaw(task,rows,text,tokens),text,tokens);}catch{/* No unsafe candidate set. */}
  const keptLocal=rows.some(x=>l.includes(x)),keptRemote=rows.some(x=>remoteOnly.includes(x));
  const source=!items.length?"manual":keptLocal&&keptRemote?"hybrid":keptLocal?"local":"model";
  const reasons=units.map(({start,end})=>({start,end,reason:items.some(a=>ranges(a).some(s=>start<s.end&&s.start<end))?"unverifiedCandidate":
    dependencyError(reason)?"dependencyUnavailable":task==="semantic"?"missingSentence":"unresolvedLayer"}));
  return {items,issues:reasons,source};
}
