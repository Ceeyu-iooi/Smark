import {parseCsv} from '../lib/csv.mjs';
import {auditCorpus, docKey, normalizeDocument} from '../research-corpus/audit.mjs';

// Future occurrences supply labels only. Never serialize words, hashes or spans.
export function design(text) {
  const chars = Array.from(text).slice(0,512);
  const cut = Math.floor(chars.length/2);
  const later = chars.slice(cut).join('');
  const hits = new Map();
  const han = c => !!c && /[\u3400-\u9fff]/u.test(c);
  for(let i=0;i<cut;i++){
    if(!han(chars[i])) continue;
    for(let n=2;n<=4 && i+n<=cut && han(chars[i+n-1]);n++){
      const word = chars.slice(i,i+n).join('');
      const h = hits.get(word) ?? {count:0,first:i,left:0,right:0};
      h.count++; h.last=i;
      if(!han(chars[i-1])) h.left++;
      if(i+n===cut || !han(chars[i+n])) h.right++;
      hits.set(word,h);
    }
  }
  if(hits.size<5 || chars.length-cut<8) return null;
  return [...hits].sort((a,b)=>b[1].count-a[1].count || a[1].first-b[1].first || a[0].length-b[0].length)
    .slice(0,120).map(([word,h])=>{
      const n=word.length;
      return [1,Math.log1p(h.count),+(n===2),+(n===3),h.first/cut,(h.last-h.first)/cut,
        h.left/h.count,h.right/h.count,Math.min(1,h.count*n/cut),new Set(word).size/n,+later.includes(word)];
    });
}

export function features(csv){
  const {summary,manifest}=auditCorpus(csv);
  const docs = new Map(parseCsv(csv.replace(/^\uFEFF/u,'')).slice(1).flat().map(t=>[docKey(t),normalizeDocument(t)]));
  const groups={train:[],dev:[],test:[]};
  for(const {id,eligible,split} of manifest.documents){
    if(!eligible) continue;
    const rows=design(docs.get(id));
    if(rows) groups[split].push(rows);
  }
  return {groups,preQuarantineSplits:summary.documentSplit,quarantinedDocuments:summary.quarantinedDocuments};
}
