// Select only source literals that the existing segmentation converter can
// keep whole. These are internal no-cut hints, never proposed word boundaries.
const forbidden=/[\p{White_Space}\p{C}\p{P}]/u;
export function firstSourceGraphemes(text,segmenter,grounded) {
  // Plain ASCII's only multi-codepoint grapheme is CRLF; do not hint it.
  if(/^[\x00-\x7f]*$/u.test(text))return;
  let start=0;const rows=[];
  for(const {segment} of segmenter.segment(text)){
    const chars=Array.from(segment),end=start+chars.length;
    if(chars.length>1 && chars.length<=8 && /^[\p{L}\p{N}\p{S}]$/u.test(chars[0]) &&
        !forbidden.test(segment.replaceAll("\u200d","")) && grounded(start,end,segment)) {
      const row=[start,end,segment];
      if(Buffer.byteLength(JSON.stringify([...rows,row]),"utf8")<=160)rows.push(row);
      if(rows.length===3)break;
    }
    start=end;
  }
  return rows.length?rows:undefined;
}
