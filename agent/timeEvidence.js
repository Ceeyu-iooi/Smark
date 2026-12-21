// Source-only anchors for final NER reconciliation. A formatting match alone
// is not enough: complete dates must be possible, and clock ranges need a cue.
const dates=/(?<![0-9A-Za-z])(?<year>[0-9]{4})年(?<month>[0-9]{1,2})月(?<day>[0-9]{1,2})[日号](?<clock>[ \t]*[0-9]{1,2}[:：][0-9]{2})?/gu;
const yearlessDates=/(?<![0-9A-Za-z年/／.．])(?<month>[0-9]{1,2})月(?<day>[0-9]{1,2})[日号](?<dayPart>凌晨|清晨|早上|上午|中午|下午|傍晚|晚上)?(?<clock>[ \t]*[0-9]{1,2}[:：][0-9]{2})?/gu;
const yearlessCue=/(?:(?:安排|排期|定)(?:定在|定于|在|于|为|是)|(?:时间|日期|时段)(?:定为|设为|为|是|在)?|(?:保留|有效|截止)(?:到|至))[：: \t]*$/u;
const lunarCue=/(?:农历|阴历|旧历)[^。！？；;，,\r\n]{0,14}$/u;
const clockRanges=/(?<![0-9A-Za-z/／.．])(?<![0-9][:：])(?<a>[0-9]{1,2})[:：](?<am>[0-9]{2})[ \t]*[-－—–~～至][ \t]*(?<b>[0-9]{1,2})[:：](?<bm>[0-9]{2})(?![0-9:：])/gu;
const clockCue=/(?:时间(?:段)?|时段|限时|(?:开放|预约|服务|营业|值班|接待|受理|提交|维护|考试|门诊)窗口)(?:设为|定为|为|是|从|在)?[：: \t]*$/u;
const identifierCue=/(?:编号|工单号|订单号|配置版本|版本号?|型号|代号)(?:为|是)?[：: \t]*$/u;
const toMinutes=(h,m,last=false)=>h<24 && m<60 || last && h===24 && m===0 ? h*60+m : -1;
export function actualDate(year,month,day) {
  if(year<1583 || month<1 || month>12 || day<1) return false;
  const leap=year%4===0 && (year%100!==0 || year%400===0);
  return day<=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31][month-1];
}

// Raw HanLP, UIE and deterministic extraction can independently supply full
// or partial TIME spans. A rejected complete Gregorian date cannot be repaired
// by accepting its month/day fragments as separate time mentions. Leave early
// historical and explicitly lunar dates alone (no Gregorian inference).
export function impossibleGregorianDates(text) {
  const ranges=[];
  let previous=0,start=0;
  for (const m of text.matchAll(/(?<![0-9A-Za-z])([0-9]{4})年([0-9]{1,2})月([0-9]{1,2})[日号]/gu)) {
    if (+m[1]<1583 || actualDate(+m[1],+m[2],+m[3]) ||
        /(?:农历|阴历|旧历|藏历|回历|儒略历)[^。！？；;，,\r\n]{0,14}$|(?:公元前|西元前)[ \t]*$/u.test(text.slice(Math.max(0,m.index-24),m.index)) ||
        /^[ \t]*[（(]?(?:农历|阴历|旧历|藏历|回历|儒略历)/u.test(text.slice(m.index+m[0].length,m.index+m[0].length+16))) continue;
    start+=Array.from(text.slice(previous,m.index)).length;
    previous=m.index;
    ranges.push({start,end:start+m[0].length});
  }
  return ranges;
}

export function timeEvidence(text) {
  const candidates=[];
  for(const m of text.matchAll(dates)){
    const {year,month,day,clock}=m.groups;
    const left=text.slice(Math.max(0,m.index-24),m.index);
    if(!actualDate(+year,+month,+day) || identifierCue.test(left)) continue;
    let word=m[0];
    if(clock){
      const [hour,minute]=clock.trim().split(/[:：]/u).map(Number);
      const right=text.slice(m.index+word.length,m.index+word.length+8);
      if(toMinutes(hour,minute)<0 || /^(?:[0-9:：]|[ \t]*[-－—–~～至])/u.test(right))
        word=word.slice(0,-clock.length);
    }
    if(text[m.index+word.length]==="历") continue;
    candidates.push({index:m.index,word});
  }
  // Missing years are not inferred. Only an explicit scheduling cue
  // allows a literal short date; 2000 is used solely to allow possible Feb 29.
  for(const m of text.matchAll(yearlessDates)){
    const {month,day,dayPart,clock}=m.groups;
    const left=text.slice(Math.max(0,m.index-28),m.index);
    const right=text.slice(m.index+m[0].length,m.index+m[0].length+9);
    if(!actualDate(2000,+month,+day)||!yearlessCue.test(left)||lunarCue.test(left)||
       identifierCue.test(left)||/^[ \t]*(?:[0-9:：点时分历]|[-－—–~～至])/u.test(right)) continue;
    if(dayPart&&(clock||/^[ \t]*[零〇一二三四五六七八九十两]/u.test(right))) continue;
    if(clock){
      const [hour,minute]=clock.trim().split(/[:：]/u).map(Number);
      if(toMinutes(hour,minute)<0) continue;
    }
    candidates.push({index:m.index,word:m[0]});
  }
  for(const m of text.matchAll(clockRanges)){
    const {a,am,b,bm}=m.groups;
    const left=text.slice(Math.max(0,m.index-32),m.index);
    const first=toMinutes(+a,+am), last=toMinutes(+b,+bm,true);
    if(first<0 || last<0 || first>=last || !clockCue.test(left)) continue;
    candidates.push({index:m.index,word:m[0]});
  }
  candidates.sort((a,b)=>a.index-b.index);
  let from=0,start=0;
  return candidates.map(({index,word})=>{
    start+=Array.from(text.slice(from,index)).length;
    from=index;
    return {start,word};
  });
}
