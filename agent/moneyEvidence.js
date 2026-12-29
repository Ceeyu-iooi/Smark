import {maskedPeople} from './personAlias.js';
import currency from './currencyWeights.json' with {type:'json'};
import { convertItems, positions, toRaw } from "./contract.js";

const number = String.raw`(?:[0-9]{1,3}(?:[,，][0-9]{3})+|[0-9]+)(?:[.．][0-9]+)?`;
const units = "新加坡元|瑞士法郎|人民币(?!\\s*[（(]?[零壹贰貳叁參肆伍陆陸柒捌玖拾佰仟萬万億亿0-9])|美元|日元|港元|港币|欧元|英镑|加元|澳元|韩元|新币";
const capitals = "[零壹贰貳叁參肆伍陆陸柒捌玖拾佰仟萬万億亿]{1,32}[元圆圓](?:[零壹贰叁肆伍陆柒捌玖]角)?(?:零?[壹贰叁肆伍陆柒捌玖]分)?[整正]?";
const explicit = new RegExp(String.raw`(?:${capitals}|人民币(?![零壹贰貳叁參肆伍陆陸柒捌玖拾佰仟萬万億亿])[ \t]*${number}[ \t]*(?:[万亿])?元|${number}[ \t]*(?:[万亿])?(?:${units}|元|块钱))`, "gu");
// Only for a bounded payment argument with an already verified predicate.
const wholeAmount = new RegExp("^(?:人民币)?" + number + "(?:[万亿])?元$", "u");
export const isYuanAmount = value => wholeAmount.test(value);
const namedUnit=new RegExp(`(?:${units})$`, "u");
// Explicit currency contexts retained by tools/fit-contexts.mjs (support >= 10).
const currencyContext = /(?:借款|本金|偿还|归还|利息|欠款|出借|尚欠|本息|还款|金额|价款|费用|售价|票价|租金|运费|会费|预算|退款|支付|报价|收款|付款|付了)(?:为|是|了|共计|共)?[：: \t]*$/u;
const nonAmountContext = /(?:编号|版本号?|标识(?:符)?|型号|代号|订单号|批次号)[：: \t]*$/u;

/** Offer only complete number + unit spellings. Unmarked 元 needs an
 * explicit money cue; malformed groups, IDs and signed ranges aren't inferred. */
function currencyHint(left,word) {
  const number=word.match(/^\d+(?:[,，]\d{3})*(?:[.．]\d+)?/u)?.[0];
  if(!number)return false;
  const context=left.slice(-14);
  const signals=[true,/人民币\s*$/u.test(context),/借|款|钱|偿|付|额|价|罚金|支付|元|退|利息|收取|现金/u.test(context),
    /[,，.．]/u.test(number),number.length>=3,/某$|编号$|第$/u.test(context)];
  const logit=currency.weights.reduce((v,w,i)=>v+(signals[i]?w:0),0);
  return 1/(1+Math.exp(-logit))>currency.cutoff;
}
export function moneyEvidence(text, { judgment = false } = {}) {
  const results=[];
  let converted=0, cp=0;
  // Mask the alias suffix in the search buffer only. Keep both offsets and source intact.
  let buffer=text;
  if(/某\d{4}[,，]/u.test(text)){
    const chars=Array.from(text);
    for(const {end} of maskedPeople(text))if(/\d/u.test(chars[end]??''))chars[end-1]='甲';
    buffer=chars.join('');
  }
  for(const m of buffer.matchAll(explicit)){
    const left=buffer.slice(Math.max(0,m.index-28),m.index);
    const right=text.slice(m.index+m[0].length,m.index+m[0].length+5);
    if(!m[0].startsWith("人民币") && /[A-Za-z0-9+\-−¥￥＄$€]$/u.test(left) ||
       /[0-9](?:[.．,，]|[ \t]*[-－−–—~～至到][ \t]*)$/u.test(left) || nonAmountContext.test(left) ||
       /^[0-9A-Za-z]|^(?:器件|件|素|组|音|子)/u.test(right)) continue;
    if(!/^[零壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]/u.test(m[0]) && !m[0].startsWith("人民币") && !namedUnit.test(m[0]) &&
       !((currencyHint(left,m[0]) || /^\d{1,3}[，,]\d{3}/u.test(m[0])) && /(?:原告|被告|诉讼|借款|判决|罚金|盗窃|诈骗)/u.test(text.slice(0,2000))) && !currencyContext.test(left) && !(judgment && /(?:收取|收到|给付|返还|归还|赔偿|赔付|转账|汇款|借入|借得|收受|罚金|罚款)(?:共计|合计|了|为)?[：: \t]*$/u.test(left))) continue;
    cp+=Array.from(text.slice(converted,m.index)).length;
    converted=m.index;
    results.push({word:m[0],start:cp,end:cp+Array.from(m[0]).length});
  }
  return results;
}

/** A bare model number can be discarded only if every literal appearance
 * is a verified fragment of a complete amount or an explicitly named ID. */
export function contradictedBareMoney(text) {
  const chars=Array.from(text), covers=new Uint8Array(chars.length), known=new Map();
  const isId=/(?:编号|备注号|版本号?|标识符?|型号|代号|订单号|批次号|设备号)(?:为|是)?[：: \t]*$/u;
  for(const {start,end} of moneyEvidence(text)) covers.fill(1,start,end);
  return word=>{
    if(!/^[0-9]{1,24}$/u.test(word)) return false;
    if(!known.has(word)){
      const starts=positions(text,word);
      known.set(word,starts.length>0 && starts.every(start=>{
        if(covers.subarray(start,start+word.length).every(unit=>unit===1)) return true;
        const left=chars.slice(Math.max(0,start-22),start).join("");
        const right=chars.slice(start+word.length,start+word.length+24).join("");
        // In prose the decimal/grouping punctuation can also end the ID.
        // If another digit follows it, the model may have quoted only part
        // of a number, so don't classify that ambiguous occurrence as an ID.
        return isId.test(left) && !/^(?:[A-Za-z\p{Nd}]|[.,．，][ \t\u3000]*\p{Nd})/u.test(right);
      }));
    }
    return known.get(word);
  };
}

/** Patch obvious omissions in a successfully returned NER layer only.
 * Preserve existing spans except provably chopped numeric tails of the same
 * amount. A conflicting label or an overlapping independent span blocks repair. */
export function reconcileMoney(text,items) {
  const candidates=moneyEvidence(text);
  // A numbered alias is not a monetary value when a currency prefix follows it.
  items=items.filter(item=>!(item.label==="MONEY" && /^\d*人民币$/u.test(item.itemText) &&
    item.spans.every(span=>candidates.some(c=>c.start===span.end||c.start===span.end-3))));
  if(!candidates.length) return items;
  const byEnd=new Map(candidates.map(c=>[c.end,c]));
  const chars=Array.from(text), chopped=new Map(), occupied=new Uint8Array(chars.length);
  for(const item of items){
    const span=item.spans.length===1 && item.spans[0];
    const c=span && byEnd.get(span.end);
    const clipped=c && item.label==="MONEY" && c.start<span.start &&
      /^[0-9]/u.test(item.itemText) &&
      /[0-9](?:[.．,，])?$/u.test(chars.slice(c.start,span.start).join(""));
    if(clipped){
      if(!chopped.has(c)) chopped.set(c,[]);
      chopped.get(c).push(item);
    }else for(const s of item.spans) occupied.fill(1,s.start,s.end);
  }
  const offsets=new Map(), additions=[], removed=new Set();
  for(const c of candidates){
    if(occupied.subarray(c.start,c.end).includes(1)) continue;
    if(!offsets.has(c.word)) offsets.set(c.word,positions(text,c.word));
    const occurrence=offsets.get(c.word).indexOf(c.start);
    if(occurrence<0) continue;
    additions.push({itemText:c.word,label:"MONEY",occurrence});
    for(const item of chopped.get(c)??[]) removed.add(item);
    occupied.fill(1,c.start,c.end);
  }
  if(!additions.length) return items;
  return convertItems("ner",[...toRaw("ner",items.filter(item=>!removed.has(item)),text),...additions],text)
    .sort((a,b)=>a.spans[0].start-b.spans[0].start);
}
