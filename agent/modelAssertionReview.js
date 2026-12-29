const clauseBoundary = /[。！？!?\r\n]/u;
const completeAction = /^[\p{Script=Han}]{2,12}$/u;
const headDecoration = /^[ \t]*(?:\p{Extended_Pictographic}\uFE0F?[ \t]*)?$/u;
export const assertionReviewLimit = 12;
export const assertionReviewSource = "model-exact-clause";

export function compareAssertionReview(a,b) {
  return a.start-b.start || a.end-b.end || a.subject.start-b.subject.start ||
    a.subject.end-b.subject.end || a.object.start-b.object.start ||
    a.object.end-b.object.end || (a.label<b.label?-1:a.label>b.label?1:0);
}

function exactSpan(row,chars) {
  return Boolean(row && typeof row==="object" && Object.keys(row).length===3 &&
    typeof row.itemText==="string" && /^[\p{L}\p{N}·]{1,36}$/u.test(row.itemText) &&
    Number.isSafeInteger(row.start) && Number.isSafeInteger(row.end) &&
    row.start>=0 && row.end>row.start && row.end<=chars.length &&
    chars.slice(row.start,row.end).join("")===row.itemText);
}

function skipHorizontal(chars,i,step) {
  while(i>=0 && i<chars.length && /[^\S\r\n]/u.test(chars[i]))i+=step;
  return chars[i];
}

const quoteOpen=new Map([["“","”"],["‘","’"],["「","」"],["『","』"],['"','"']]);
const quoteClose=new Set(quoteOpen.values());
function outsideQuotes(chars,end) {
  const stack=[];
  for(let i=0;i<end;i++){
    const ch=chars[i];
    if(stack.length && stack.at(-1)===ch)stack.pop();
    else if(quoteOpen.has(ch))stack.push(quoteOpen.get(ch));
    else if(quoteClose.has(ch))return false;
  }
  return !stack.length;
}

/** This intentionally only accepts a whole, simple active sentence and an
 * anchored original citation covering both roles and the verb. A literal
 * label such as 拟签署 remains planned; words are not upgraded to factual status.
 * Disallow missing modifiers, quoted claims and rehomed citations. */
export function exactAssertionReview(row,chars) {
  if(!row || Object.keys(row).length!==7 || typeof row.label!=="string" || !completeAction.test(row.label) ||
      typeof row.itemText!=="string" || !Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) ||
      row.start<0 || row.end<=row.start || row.end>chars.length || row.end-row.start>144 ||
      !exactSpan(row.subject,chars) || !exactSpan(row.object,chars) ||
      row.subject.start<row.start || row.subject.end>=row.object.start || row.object.end>row.end ||
      row.subject.itemText===row.object.itemText || row.itemText!==chars.slice(row.start,row.end).join(""))return false;
  const c=row.citation;
  if(!c || Object.keys(c).length!==3 || typeof c.itemText!=="string" ||
      !Number.isSafeInteger(c.start) || !Number.isSafeInteger(c.end) ||
      c.start<row.start || c.end>row.end || c.start>row.subject.start || c.end<row.object.end ||
      c.itemText!==chars.slice(c.start,c.end).join(""))return false;
  const previous=skipHorizontal(chars,row.start-1,-1), next=skipHorizontal(chars,row.end,1);
  if((previous!==undefined && !clauseBoundary.test(previous)) ||
     (next!==undefined && !clauseBoundary.test(next) && !clauseBoundary.test(chars[row.end-1]??"")))return false;
  const lead=chars.slice(row.start,row.subject.start).join(""), between=chars.slice(row.subject.end,row.object.start).join("");
  const tail=chars.slice(row.object.end,row.end).join("");
  return headDecoration.test(lead) && [row.label,row.label+"了",row.label+"过"].includes(between) &&
    /^[。！？!?\r\n]*$/u.test(tail) && outsideQuotes(chars,row.start);
}

export function assertionReviewRow(task,item,citation) {
  if(!item || item.spans?.length!==1)return;
  const role=entry=>{
    const span=entry?.spans?.length===1?entry.spans[0]:undefined;
    return span?{itemText:entry.itemText,start:span.start,end:span.end}:undefined;
  };
  const subject=task==="relations"?role(item.subject):item.roles?.subject?.length===1?role(item.roles.subject[0]):undefined;
  const object=task==="relations"?role(item.object):item.roles?.object?.length===1?role(item.roles.object[0]):undefined;
  if(!subject || !object || (task==="events" && Object.keys(item.roles).length!==2))return;
  const [{start,end}]=item.spans;
  return {label:item.label,itemText:item.itemText,start,end,subject,object,citation};
}

export function offsetAssertionReviewRow(row,offset) {
  const shift=r=>({...r,start:r.start+offset,end:r.end+offset});
  return {...shift(row),subject:shift(row.subject),object:shift(row.object),citation:shift(row.citation)};
}
