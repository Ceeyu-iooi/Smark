import { isCaseRecord, recordStructure } from "./localRecord.js";
import {randomUUID} from 'node:crypto';
import {requireValue, validateCoverage} from './contract.js';
import {deriveStructure} from './localSemanticOutline.js';

// Work in the contract's Unicode-code-point coordinates; never recover an offset by
// matching a repeated string. Opaque source (quoted examples, code, etc.) is not
// evidence for the author's argument. Structural evidence wins over discourse cues.
const frames = [
  ['TOPIC', /^(?:(?:本文|本章|本节|本报告|本次会议|本次讨论|本次研究)(?:将|拟)?(?:重点|主要|着重)?(?:研究|探讨|讨论|介绍|聚焦|阐述|围绕)|(?:主题|议题|研究目的|核心问题)(?:是|为|[：:]))/u],
  ['CONCLUSION', /^(?:(?:综上所述|总而言之|由此可见|由此可知|综上可知|总体而言|总的来说|综上|总之|因此|故而|所以(?!然))[，,：:]?|(?:结论|小结|结语|最终结论|研究结论)(?:是|为|[：:]))/u],
  ['EXPLANATION', /^(?:(?:举例来说|举个例子|举例而言|例如|比如说|比如|譬如|换句话说|换言之|也就是说|具体而言|具体来说|这是因为|其原因是|原因在于|原因是|这是由于|这意味着|因为|由于)[，,：:]?|(?:原因|理由|注|备注|释义|定义|说明|解释|示例|补充说明)[：:]|[\p{L}\p{N}]{1,18}(?<![不非未])(?:是指(?!挥|导|向|针|标|令|南|定|示|控|纹)|指的是|特指))/u],
];
const meta = /(?:这个词|这一说法|提示词|短语|占位符|连接词|(?:这些|这几|这两)个字|(?:结论|解释|话题|主题|说法|含义)(?:不明|尚未|不详|待定|有误)|(?:教你|练习|示例|模板)(?:如何)?(?:写|使用)(?:总结|说明|结论))/u;
const guess = /^(?:如果|假如|假设|要是|据说|据称|听说|试问|请问|能否|为什么|为何|如何|什么是)/u;
const missing = /^(?:待定|不详|略|有误|尚未|未知|无|缺失|空白|待补|暂无|见下文)(?:\s*$|[，,：:。！？!?])/u;
const inlineOrdinal = /^(?:(首先|其次|再次|最后)(?=[，,:：])|([一二三四五六七八九十])(是|要)(?!数字|自然数|奇数|偶数|质数|合数|整数|素数)|([①-⑳]))/u;
const han = '一二三四五六七八九十';
const order = ['首先','其次','再次','最后'];
const brackets = new Map([['“','”'],['‘','’'],['「','」'],['『','』'],['《','》'],['"','"'],['（','）'],['(',')'],['【','】'],['[',']']]);
const strong = /[。！？!?；;]/u;
const comma = /[，,]/u;
const sc = /\s/u;
// Paired connective evidence needs both sides in the same unquoted unit.
const discourse = [
  // Paired discourse cues require two substantive arguments in one unquoted unit.
  ['EXPLANATION', /^(?:尽管|虽然|即使)[^，,。！？]{2,60}[，,]\s*(?:但是|然而|不过|却|但|仍然|依然)/u],
  ['CONCLUSION', /^(?:据此|基于上述(?:分析|事实|结果)|综合以上(?:分析|事实|结果))[，,]\s*(?:我们)?(?:可以|可)?(?:得出|推断|判定|认为|断定)/u],
  ['TOPIC', /^(?:本研究|本报告|本文|本项目|本课题|本次实验|本章|本节)(?:的目的(?:是|在于)|旨在|主要关注|重点考察|聚焦于|着眼于)/u],
  ['EXPLANATION', /^(?:(?:之所以|[^，,。！？]{1,18}之所以)[^，,。！？]{1,36}[，,]?\s*(?:是因为|是由于|在于)|所谓[^，,。！？]{1,22}[，,]?\s*(?:就是指|是指(?!挥)|指的是))/u],
  ['CONCLUSION', /^(?:由此(?:可以|可)(?:推断|推知|得出|判断)|据此(?:可以|可)(?:推断|得出|认定)|这(?:一结果|些结果|一现象)?(?:表明|说明)(?!书|文|材料|了什么))[，,：:]?/u],
];
function frame(body,localOnly) {
  const s=body.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u,'').trim();
  if (!/[\p{L}\p{N}]/u.test(s) || guess.test(s) || meta.test(s) || /[？?]$/u.test(s)) return null;
  const supplemental=localOnly && !/不能据此|无法据此|并不意味着|[“”‘’「」『』\x60]|并非|不代表|不足以|是否|假设|据说|待验证/u.test(s);
  for (const [label,re] of supplemental?[...frames,...discourse]:frames) {
    const m=re.exec(s); if (!m) continue;
    const tail=s.slice(m[0].length).trim();
    if (/[\p{L}\p{N}]/u.test(tail) && !missing.test(tail) && !guess.test(tail)) return label;
  }
  return null;
}
function numericOrdinal(body) {
  const m=/^(?:([1-9]\d?)([、.．])|[（(]([1-9]\d?)[）)])\s*(?=[\p{Script=Han}A-Za-z])/u.exec(body);
  return m ? [m[2]??"bracket",Number(m[1]??m[3])] : null;
}
function ordinal(body,localOnly) {
  if(localOnly && numericOrdinal(body))return numericOrdinal(body);
  const m=inlineOrdinal.exec(body); if (!m||!/[\p{L}\p{N}]/u.test(body.slice(m[0].length))) return null;
  if (m[1]) return ['steps',order.indexOf(m[1])+1];
  if (m[2]) return [m[3],han.indexOf(m[2])+1];
  return ['circled',m[4].codePointAt(0)-0x245f];
}
function prose(chars,row,record,localOnly) {
  const out=[],stack=[]; let from=row.start;
  const emit=(at)=>{
    let l=from,r=at;from=at;
    while(l<r&&sc.test(chars[l]))l++;
    while(r>l&&sc.test(chars[r-1]))r--;
    if(l<r)out.push({start:l,end:r,body:chars.slice(l,r).join('')});
  };
  let code=0;
  for(let i=row.start;i<row.end;i++){
    const ch=chars[i];
    if(ch==='`'){
      let n=1;while(i+n<row.end&&chars[i+n]==='`')n++;
      if(!code)code=n;else if(code===n)code=0;i+=n-1;continue;
    }
    if(code)continue;
    if(stack.at(-1)===ch){stack.pop();continue;}
    if(brackets.has(ch)){stack.push(brackets.get(ch));continue;}
    if(stack.length)continue;
    if(strong.test(ch)){
      while(i+1<row.end&&strong.test(chars[i+1]))i++;
      emit(i+1);continue;
    }
    if(comma.test(ch)){
      const next=chars.slice(i+1,Math.min(i+22,row.end)).join('').trimStart();
      // Only start a second discourse unit when there is an explicit new role.
      if(inlineOrdinal.test(next)||/^(?:综上|因此|总之|故而|所以(?!然)|这是因为|例如|换言之|由此可见)/u.test(next))emit(i+1);
    }
  }
  emit(row.end);
  if(stack.length||code)return [{start:row.start,end:row.end,label:'OTHER'}];
  if(localOnly){
    // Split a heading from its first item only after a matching second
    // item was observed outside all paired delimiters. Never split dates.
    for(let i=0;i+1<out.length;i++){
      const p=out[i],next=numericOrdinal(out[i+1].body);
      if(!next||next[1]!==2)continue;
      const prefix=/^[^：:。；;“”「」『』《》\x60]{1,80}[：:]\s*/u.exec(p.body)?.[0];
      if(!prefix||guess.test(prefix)||meta.test(prefix))continue;
      const body=p.body.slice(prefix.length),first=numericOrdinal(body);
      if(!first||first[1]!==1||first[0]!==next[0])continue;
      const start=p.start+Array.from(prefix).length;
      out.splice(i,1,{start:p.start,end:start,body:prefix},{start,end:p.end,body});
      i++;
    }
  }
  return out.map((p,i)=>{
    const m=ordinal(p.body,localOnly);
    const adjacent=[[-1,out[i-1]], [1,out[i+1]]].some(([d,b])=>{
      if(!m||!b||guess.test(b.body)||meta.test(b.body)||/[?？]$/u.test(b.body))return false;
      const q=ordinal(b.body,localOnly);
      return q&&q[0]===m[0]&&(q[1]===m[1]+d||
        (m[0]==='steps' && (d>0?m[1]===2&&q[1]===4:m[1]===4&&q[1]===2)));
    });
    const list=adjacent&&!guess.test(p.body)&&!meta.test(p.body)&&!/[?？]$/u.test(p.body);
    return {start:p.start,end:p.end,label:list?'LIST_ITEM':frame(p.body,localOnly)??(record ? recordStructure(p.body) : null)??'OTHER'};
  });
}

/** Return complete, exact-source candidates for human review. Never claim an
 * all-OTHER result as a successful semantic detection (no structural evidence).
 * OTHER outside supported evidence is a residual category, not high confidence.
 */
export function localSemanticItems(text,options) {
  requireValue(typeof text==='string'&&text.isWellFormed(),'invalidText');
  const chars=Array.from(text);
  requireValue(chars.length>0&&chars.length<=10000&&text.trim(),'invalidText');
  const record=isCaseRecord(text);
  const {source,evidence}=deriveStructure(chars);
  const ranges=[];let j=0, consumed=0;
  for(const row of source){
    if(row.start===row.end||row.end<=consumed)continue;
    const e=evidence[j];
    if(e&&e.fullSpan.start===row.start){
      ranges.push({...e.fullSpan,label:e.label});consumed=e.fullSpan.end;j++;continue;
    }
    if(row.kind==='source') ranges.push(...prose(chars,row,record,options?.localOnly));
    else ranges.push({start:row.start,end:row.end,label:'OTHER'});
  }
  requireValue(ranges.some(r=>r.label!=='OTHER'),'localEvidenceInsufficient','未识别到有明确依据的语义结构，请人工复核。');
  const items=ranges.map(({start,end,label})=>{
    const itemText=chars.slice(start,end).join('');
    return {itemId:randomUUID(),itemText,label,spans:[{start,end,surfaceText:itemText}]};
  });
  validateCoverage('semantic',items,text);
  return items;
}
