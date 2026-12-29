import {parseSourceBlocks} from './localReviewSourceBlocks.mjs';
// Only an explicit quote and a standalone example heading, until a physical blank.
export function boundedLiteralSpans(chars){
 let mode=null;
 const spans=[];
 for(const row of parseSourceBlocks(chars)){
  if(row.kind==='blank'){mode=null;continue;}
  if(row.context==='quoted'&&row.body.startsWith('>'))mode='quote';
  else if(row.kind==='source'&&/^例句(?:如下|为下)?[：:]$/u.test(row.body))mode='example';
  else if(mode==='quote'&&row.context!=='quoted')mode=null;
  else if(mode==='example'&&/^(?:正文(?:如下)?|正文续|例句结束|引用结束|示例结束)[：:。.!！]?$/u.test(row.body))mode=null;
  if(mode)spans.push(row);
 }
 return spans;
}
