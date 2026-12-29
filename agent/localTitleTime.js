// Source title punctuation or an explicit naming cue identifies a literal
// title, not an assertion about the time of the activity discussed in it.
const namedTitleLeft = /(?:书名|篇名|片名|剧名|歌名|刊名|标题|作品名|章节名|栏目名|节目名)[ \t　]*(?:(?:为|是|叫(?:做|作)?|改为|写作|写成|标为)[ \t　]*)?[：:]?[ \t　]*$/u;
const titleBrackets = /《([^《》\r\n\u2028\u2029]{1,160})》|〈([^〈〉\r\n\u2028\u2029]{1,160})〉/dgu;
const namedQuotes = /“([^“”\r\n\u2028\u2029]{1,160})”|「([^「」\r\n\u2028\u2029]{1,160})」|"([^"\r\n\u2028\u2029]{1,160})"/dgu;
// Restrict unfinished titles to an explicitly named and unpunctuated tail
// on the same physical line. An ordinary quote or a new clause is not proof.
const namedUnclosed = /[《〈]([^《》〈〉“”「」"\r\n\u2028\u2029。；;！？?!，,：:]{1,80})(?=\r?\n|\r|[\u2028\u2029]|$)/dgu;

function explicitTitleMask(text) {
  const ranges = [];
  for (const pattern of [titleBrackets,namedQuotes,namedUnclosed]) {
    for (const m of text.matchAll(pattern)) {
      if (pattern !== titleBrackets && !namedTitleLeft.test(text.slice(Math.max(0,m.index-48),m.index))) continue;
      ranges.push(m.indices.slice(1).find(Boolean));
    }
  }
  if (!ranges.length) return null;
  const offsets = new Uint32Array(text.length+1);
  let index=0, codePoints=0;
  for (const c of text) {
    offsets[index] = codePoints++;
    index += c.length;
  }
  offsets[index] = codePoints;
  const mask = new Uint8Array(codePoints);
  for(const [start,end] of ranges) mask.fill(1,offsets[start],offsets[end]);
  return mask;
}

export function excludeLocalTitleTimes(text, items) {
  if (!items.some(x=>x.label==="TIME")) return items;
  const mask = explicitTitleMask(text);
  if (!mask) return items;
  // Do not suppress adjacent dates with the same spelling, spans that cross
  // a title boundary, or other entity categories. Automatic NER is standoff.
  return items.filter(({label,spans})=>label!=="TIME" || !spans.every(({start,end})=>
    start<end && end<=mask.length && !mask.subarray(start,end).includes(0)));
}
