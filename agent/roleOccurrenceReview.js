export const roleReviewSource="source-role-occurrence-options-v1";
export const roleReviewLimit=12;
export const roleOptionLimit=8;
export const roleReviewReasons=new Set(["ambiguousRole","conflictingSentenceAction","invalidRoleOccurrence"]);
export const roleReviewKeys=["subject","object","time","location","cause","result"];
const refs=new Set(["literal","explicit","invalidExplicit","sentence"]);
const safeWord=s=>typeof s==="string"&&s.isWellFormed()&&s.trim()&&
  !/[\p{Cc}\u2028\u2029]/u.test(s)&&Array.from(s).length<=64;
const ownRange=(r,n)=>r&&Object.keys(r).length===2&&Number.isSafeInteger(r.start)&&
  Number.isSafeInteger(r.end)&&r.start>=0&&r.end>r.start&&r.end<=n;
const within=(start,end,scope)=>start>=scope.start&&end<=scope.end;
function exact(r,chars,max=650){
  return r&&Object.keys(r).length===3&&typeof r.itemText==="string"&&r.itemText.isWellFormed()&&
    ownRange({start:r.start,end:r.end},chars.length)&&r.end-r.start<=max&&
    chars.slice(r.start,r.end).join("")===r.itemText;
}
function occurrencePositions(text,word){
  if(!safeWord(word))return [];
  const out=[];let offset=0,previous=0,points=0;
  while((offset=text.indexOf(word,offset))>=0){
    points+=Array.from(text.slice(previous,offset)).length;out.push(points);
    previous=offset;offset+=text.codePointAt(offset)>0xffff?2:1;
  }
  return out;
}
export function shiftRoleOccurrenceDraft(draft,base){
  const shift=r=>({...r,start:r.start+base,end:r.end+base});
  return {...draft,block:shift(draft.block),citation:shift(draft.citation),roles:draft.roles.map(r=>({
    ...r,scope:r.scope?shift(r.scope):null,selectedStarts:r.selectedStarts.map(i=>i+base),
  }))};
}
// A rejected string-encoded pair may have a repeated surface. In that case
// require an already successful segmentation proving every supplied option,
// including complete boundaries for the other role and action. Never choose
// an occurrence, or retain a subset by silently dropping a bad match.
function wholeTokens(chars,segmentation,span,single=false){
  const items=segmentation?.result?.items;
  if(segmentation?.status!=="success" || !Array.isArray(items) || !items.length)return false;
  let lo=0,hi=items.length;
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2),start=items[mid]?.spans?.[0]?.start;
    if(!Number.isSafeInteger(start))return false;
    if(start<span.start)lo=mid+1;else hi=mid;
  }
  let at=span.start;
  while(at<span.end){
    const item=items[lo++],s=item?.spans?.[0];
    if(!s || item.spans.length!==1 || s.start!==at || !Number.isSafeInteger(s.end) ||
        s.end<=at || s.end>span.end || (single && s.end!==span.end) ||
        s.surfaceText!==item.itemText || chars.slice(at,s.end).join("")!==item.itemText)return false;
    at=s.end;
  }
  return at===span.end;
}
function repeatedPair(chars,roles,citation,label,segmentation){
  if(roles.filter(r=>r.kind==="multipleInCitation").length!==1 ||
     roles.some(r=>r.omitted || !["uniqueInCitation","multipleInCitation"].includes(r.kind)))return false;
  const begin=citation.start+occurrencePositions(citation.itemText,label)[0];
  const action={start:begin,end:begin+Array.from(label).length};
  if(!wholeTokens(chars,segmentation,action))return false;
  const spans=[action];
  for(const role of roles)for(const opt of role.options){
    if(!wholeTokens(chars,segmentation,opt,role.kind==="multipleInCitation") ||
        spans.some(s=>s.start<opt.end && opt.start<s.end))return false;
    spans.push(opt);
  }
  return true;
}
/** Build bounded unranked exact source options. These coordinates are not a
 * reconstructed relation, not ranked choices, and never enter a result/cache. */
export function materializeRoleOccurrenceRow(draft,text,encodedEvent=false,segmentation=null){
  const pair=encodedEvent && draft?.reason==="invalidRoles";
  if(!draft||(!pair&&!roleReviewReasons.has(draft.reason))||typeof draft.label!=="string"||
    !draft.label.trim()||draft.label.length>80||!draft.label.isWellFormed()||
    /[\p{Cc}\u2028\u2029]/u.test(draft.label))return;
  const chars=Array.from(text),{citation,block}=draft;
  if(!ownRange(block,chars.length)||block.end-block.start>2000||
      !exact(citation,chars)||!within(citation.start,citation.end,block)||
      !Array.isArray(draft.roles)||!draft.roles.length||draft.roles.length>12)return;
  const roles=[],seen=new Set();
  for(const r of draft.roles){
    if(!r||!roleReviewKeys.includes(r.role)||!Number.isSafeInteger(r.index)||r.index<0||r.index>=20||
      !safeWord(r.itemText)||!refs.has(r.reference)||!Array.isArray(r.selectedStarts))return;
    const key=r.role+":"+r.index;
    if(seen.has(key))return;
    seen.add(key);
    const size=Array.from(r.itemText).length,all=occurrencePositions(text,r.itemText);
    const inBlock=all.filter(start=>within(start,start+size,block)),inCitation=inBlock.filter(start=>within(start,start+size,citation));
    if(!inBlock.length)continue;
    let selected=[],options,kind;
    const scope=r.scope;
    if(r.reference==="explicit"){
      if(scope!==null||!r.selectedStarts.length||r.selectedStarts.length>roleOptionLimit||
        new Set(r.selectedStarts).size!==r.selectedStarts.length||
        !r.selectedStarts.every(start=>Number.isSafeInteger(start)&&inBlock.includes(start)))return;
      selected=[...r.selectedStarts].sort((a,b)=>a-b);options=selected;kind="modelSelected";
    }else{
      if(r.selectedStarts.length)return;
      if(r.reference==="sentence"){
        if(!ownRange(scope,chars.length)||!within(scope.start,scope.end,block))return;
        options=inBlock.filter(start=>within(start,start+size,scope));
        if(!options.length)continue;
        kind="roleSentence";
      }else{
        if(scope!==null)return;
        options=inCitation.length?inCitation:inBlock;
        kind=r.reference==="invalidExplicit"?"invalidExplicit":
          inCitation.length===1?"uniqueInCitation":inCitation.length>1?"multipleInCitation":"outsideCitation";
      }
    }
    roles.push({role:r.role,index:r.index,itemText:r.itemText,reference:r.reference,scope,
      selectedStarts:selected,kind,optionCount:options.length,omitted:Math.max(0,options.length-roleOptionLimit),
      options:options.slice(0,roleOptionLimit).map(start=>({start,end:start+size,
        occurrence:all.indexOf(start),inCitation:within(start,start+size,citation)}))});
  }
  if(!roles.length)return;
  roles.sort((a,b)=>roleReviewKeys.indexOf(a.role)-roleReviewKeys.indexOf(b.role)||a.index-b.index);
  if(pair){
    // Only the pure-model event path can offer this position check.
    // No event, role direction or fact is established by a token boundary.
    if(draft.roles.length!==2 || roles.length!==2 ||
       !/^[\p{Script=Han}]{2,12}$/u.test(draft.label) ||
       occurrencePositions(citation.itemText,draft.label).length!==1 ||
       !roles.every((r,i)=>r.role===roleReviewKeys[i] && r.index===0 && r.reference==="literal" &&
          r.itemText===r.itemText.trim()))return;
    if(roles.every(r=>r.kind==="uniqueInCitation")){
      const [a,b]=roles.map(r=>r.options[0]);
      if(a.end>b.start && b.end>a.start)return;
    }else if(!repeatedPair(chars,roles,citation,draft.label,segmentation))return;
  }
  return {reason:draft.reason,label:draft.label,citation,block,roles};
}
// Compare only the bounded JSON tree that we reconstructed. Do not depend
// on field order: persisted JSON objects may be reordered by the database.
function sameReceipt(expected, actual) {
  if (expected === actual) return true;
  if (!expected || !actual || typeof expected !== "object" || typeof actual !== "object" ||
      Array.isArray(expected) !== Array.isArray(actual)) return false;
  const keys = Object.keys(expected);
  return keys.length === Object.keys(actual).length &&
    keys.every(key => Object.hasOwn(actual, key) && sameReceipt(expected[key], actual[key]));
}

export function exactRoleOccurrenceReview(row,text,encodedEvent=false,segmentation=null){
  if(typeof text!=="string"||!row||Object.keys(row).length!==5||!Array.isArray(row.roles)||!row.roles.length||row.roles.length>12||
    row.roles.some(r=>!r||typeof r!=="object"||Array.isArray(r)))return false;
  const draft={reason:row.reason,label:row.label,citation:row.citation,block:row.block,
    roles:row.roles.map(({role,index,itemText,reference,scope,selectedStarts})=>({role,index,itemText,reference,scope,selectedStarts}))};
  const rebuilt=materializeRoleOccurrenceRow(draft,text,encodedEvent,segmentation);
  return Boolean(rebuilt&&sameReceipt(rebuilt,row));
}
export function compareRoleOccurrenceReview(a,b){
  return a.citation.start-b.citation.start||a.citation.end-b.citation.end||
    a.label.localeCompare(b.label)||a.reason.localeCompare(b.reason)||
    JSON.stringify(a.roles).localeCompare(JSON.stringify(b.roles));
}
