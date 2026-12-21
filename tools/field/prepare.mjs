import {parseCsv} from '../lib/csv.mjs';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {nameSignals} from '../../agent/nameSignals.js';
const rows=parseCsv(readFileSync('profile/data/train.csv','utf8').replace(/^\uFEFF/, '')).slice(1);
const texts=[...new Set(rows.flat())];
const groups=[[],[],[]], sizes=[0,0,0],sample=[];
for(const text of texts){
  // Keep documents differing only in whitespace, numbers or punctuation together.
  const key=text.normalize('NFKC').replace(/[\s\p{P}\p{N}]/gu,'');
  const bucket=createHash('sha256').update('party-boundaries:v3:'+key).digest().readUInt32LE()%10;
  const index=bucket<7?0:bucket===7?1:2;
  sizes[index]++;
  if(index===1)sample.push(text);
  for(const match of text.matchAll(/(?:^|[\s。；，])(?:原告|被告人?|上诉人|被上诉人|申请人|被申请人)[：:\s]*([\p{Script=Han}×＊0-9]{2,15})/gu)){
    const tail=match[1];
    const after=text.slice(match.index+match[0].length,match.index+match[0].length+6);
    // Distant labels from explicit listings. Ambiguous unmasked names are excluded.
    const name=tail.match(/^[\p{Script=Han}][某×＊]{1,2}(?:[甲乙丙丁]|\d{1,3})?(?=$|诉称|辩称|提出|主张|称)/u)?.[0];
    if(!name&&!/^(?:认为|请求|提出|主张|辩称|诉称|未到庭|应当|系|向|与)|公司$/u.test(tail))continue;
    for(let n=2;n<=Math.min(7,tail.length);n++){
      const word=tail.slice(0,n);
      groups[index].push([...nameSignals(word,tail.slice(n)+after),+(word===name)]);
    }
  }
}
mkdirSync('profile/fieldwork',{recursive:true});
writeFileSync('profile/fieldwork/numeric.json',JSON.stringify({groups,sizes}));
console.log(sizes,groups.map(g=>[g.length,g.filter(x=>x.at(-1)).length]));
export {sample};
