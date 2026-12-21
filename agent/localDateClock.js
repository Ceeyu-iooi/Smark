import {hanlpRows} from "./localEvidence.js";
import {convertItems, positions} from "./contract.js";
import {actualDate} from "./timeEvidence.js";

const datedClock = /(?<![0-9A-Za-z年/／.．-])(?:(?<year>[0-9]{4})年)?(?<month>[0-9]{1,2})月(?<day>[0-9]{1,2})[日号](?<dateEnd>)(?<dateGap>[ \t　]*)(?<part>凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜间)?(?:(?<hour>[0-9]{1,2})[:：](?<minute>[0-9]{2})|(?<statedHour>[0-9]{1,2}|[零〇一二三四五六七八九十两]{1,3})点(?:半|(?<statedMinute>[0-9]{1,2}|[零〇一二三四五六七八九十两]{1,3})分)?)/dgu;
const blockedLeft = /(?:(?:配置版本|版本号?|工单号|订单号|序列号|代号|型号|编号|验证码|密码)(?:为|是)?[：:”“「『"'\s]*$|(?:农历|阴历|旧历|藏历|回历|儒略历)[^。！？；;，,\r\n]{0,14}$|(?:公元前|西元前)[ \t]*$)/u;
const blockedRight = /^(?:[0-9A-Za-z:：点分秒半刻]|[零〇一二三四五六七八九十两]|[ \t　]*[-－—–~～至到])/u;
const digitWords = "零一二三四五六七八九";
function clockNumber(word) {
  if (/^[0-9]{1,2}$/u.test(word)) return Number(word);
  if (word==="两") return 2;
  if (word==="〇") return 0;
  if (word.length===1 && word!=="十") return digitWords.indexOf(word);
  const m=word.match(/^([一二三四五]?)[十]([一二三四五六七八九]?)$/u);
  return m ? 10*(m[1]?digitWords.indexOf(m[1]):1)+(m[2]?digitWords.indexOf(m[2]):0) : -1;
}

export function mergeLocalDateClocks(text, items, localNlp) {
  // This only reconciles boundaries of accepted local results. It never
  // labels a date lacking an existing exact date anchor or swallows a
  // genuine competing span. Classic HanLP can tokenize the complete day
  // suffix with trailing whitespace (e.g. "30日　") as an organization.
  const javaRows = hanlpRows(localNlp);
  const javaOrgOffsets = javaRows
    ? new Set(javaRows.filter(r=>Array.isArray(r) && r[2]==="ORGANIZATION" &&
      Number.isInteger(r[0]) && Number.isInteger(r[1])).map(r=>r[0]+":"+r[1]))
    : null;
  const timeAt = new Map();
  for (const item of items)
    if (item.label==="TIME" && item.spans.length===1) {
      const {start,end}=item.spans[0];
      if (!timeAt.has(start)) timeAt.set(start,new Set());
      timeAt.get(start).add(end);
    }
  if (!timeAt.size) return items;

  const edits=new Map(), remove=new Set(), occurrences=new Map();
  let previous=0, codePoints=0;
  for (const m of text.matchAll(datedClock)) {
    const {year,month,day,dateGap,part,hour,minute,statedHour,statedMinute}=m.groups;
    if (!actualDate(year===undefined?2000:+year,+month,+day) ||
        blockedLeft.test(text.slice(Math.max(0,m.index-40),m.index)) ||
        blockedRight.test(text.slice(m.index+m[0].length,m.index+m[0].length+12))) continue;
    // Without an explicit day part, accept only fully specified HH:mm.
    if (!part && statedHour!==undefined) continue;
    const h=clockNumber(hour??statedHour), n=clockNumber(minute??statedMinute??"0");
    if (h<0 || h>23 || n<0 || n>59 || (/^(?:凌晨|清晨|早上|早晨|上午)$/u.test(part) && h>11)) continue;

    const word=m[0], rawDateEnd=m.indices.groups.dateEnd[0];
    codePoints+=Array.from(text.slice(previous,m.index)).length;
    previous=m.index;
    const start=codePoints,dateEnd=start+Array.from(text.slice(m.index,rawDateEnd)).length,end=start+Array.from(word).length;
    if (!timeAt.get(start)?.has(dateEnd) || timeAt.get(start).has(end)) continue;

    const overlaps=[];
    let conflict=false;
    for (const [index,item] of items.entries()) {
      if (!item.spans.some(s=>s.start<end && start<s.end)) continue;
      const s=item.spans[0];
      if (item.spans.length!==1 || s.start<start || s.end>end) {conflict=true;break;}
      // The only exception covers exactly the day digits, 日/号, and a
      // non-empty prefix of the horizontal gap. No organization text,
      // punctuation, neighbouring clock or Unicode normalization is involved.
      const dateTailNoise = item.label==="ORGANIZATION" && s.start===dateEnd-day.length-1 &&
        s.end>dateEnd && s.end<=dateEnd+dateGap.length && javaOrgOffsets?.has(s.start+":"+s.end);
      if (item.label!=="TIME" && !dateTailNoise) {conflict=true;break;}
      overlaps.push(index);
    }
    if (conflict || !overlaps.length) continue;
    if (!occurrences.has(word)) occurrences.set(word,positions(text,word));
    const occurrence=occurrences.get(word).indexOf(start);
    if (occurrence<0) continue;
    edits.set(overlaps[0],{itemText:word,label:"TIME",occurrence});
    overlaps.forEach(i=>remove.add(i));
  }
  if (!edits.size) return items;
  const replacements=convertItems("ner",[...edits.values()],text);
  const byIndex=new Map([...edits.keys()].map((i,order)=>[i,replacements[order]]));
  return items.flatMap((item,i)=>byIndex.has(i)?[byIndex.get(i)]:remove.has(i)?[]:[item]);
}
