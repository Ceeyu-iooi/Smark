// Explanations only for already-proven gaps. Never supply a label, content,
// inferred position or editable row. The browser repeats the source checks.
const fields=(r,n)=>r && typeof r==="object" && !Array.isArray(r) && Object.keys(r).length===n;
export function checkSentenceGaps(text,missing,gaps,positions) {
  if(!Array.isArray(gaps) || !gaps.length || gaps.length>128 ||
      !Array.isArray(missing) || gaps.length!==missing.length)return false;
  const chars=Array.from(text);
  let prior=0;
  return gaps.every((g,i)=>{
    if(!g || !Number.isSafeInteger(g.start) || !Number.isSafeInteger(g.end) ||
        g.start<prior || g.start>=g.end || g.end>chars.length ||
        g.start!==missing[i]?.start || g.end!==missing[i]?.end)return false;
    prior=g.end;
    if(g.code==="missingField")return fields(g,3);
    if(g.code!=="ordinalConflict" || !fields(g,7) ||
        ![g.blockStart,g.blockEnd,g.expected,g.returned].every(Number.isSafeInteger) ||
        g.blockStart<0 || g.blockStart>g.start || g.blockEnd<g.end || g.blockEnd>chars.length ||
        g.blockEnd-g.blockStart>2000 || g.expected<0 || g.returned<0 || g.expected===g.returned)return false;
    const hits=positions(chars.slice(g.blockStart,g.blockEnd).join(""),chars.slice(g.start,g.end).join(""));
    return hits[g.expected]===g.start-g.blockStart && g.returned<hits.length;
  });
}
