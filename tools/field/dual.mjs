// Stream both sources. Only counts, never the original text or keys, leave memory.
import {createReadStream,readFileSync,writeFileSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {createHash} from 'node:crypto'
import {parseCsv} from '../lib/csv.mjs'
const seen=new Set()
const sources=['csv','json'].map(name=>({name,total:0,duplicates:0,sets:Array.from({length:3},()=>({n:0,counts:Array(64).fill(0)}))}))
function consume(text,source){
  if(typeof text!=='string'||!text.trim())throw Error('Missing text')
  source.total++
  const key=createHash('sha256').update(text).digest('hex')
  if(seen.has(key)){source.duplicates++;return}
  seen.add(key)
  const split=createHash('sha256').update(text.normalize('NFKC').replace(/[\s\p{P}\p{N}]/gu,'')).digest()[0]%10
  const set=source.sets[split<7?0:split===7?1:2]
  set.n++
  // Predict currency from left context and numeric shape. The unit on the
  // right supplies a distant label and is deliberately hidden from the model.
  for(const m of text.matchAll(/\d+(?:[,，]\d{3})*(?:[.．]\d+)?/gu)){
    const left=text.slice(Math.max(0,m.index-14),m.index)
    const right=text.slice(m.index+m[0].length)
    const mask=Number(/人民币\s*$/u.test(left))+2*Number(/借|款|钱|偿|付|额|价|罚金|支付|元|退|利息|收取|现金/u.test(left))+
      4*Number(/[,，.．]/u.test(m[0]))+8*Number(m[0].length>=3)+16*Number(/某$|编号$|第$/u.test(left))
    set.counts[mask*2+Number(/^\s*[万亿]?元(?!件|素|器)/u.test(right))]++
  }
}
for(const text of parseCsv(readFileSync('profile/data/train.csv','utf8').replace(/^\uFEFF/u,'')).slice(1).flat())consume(text,sources[0])
for await(const line of createInterface({input:createReadStream('profile/data/train.json'),crlfDelay:Infinity})){
  if(line.trim())consume(JSON.parse(line).fact,sources[1])
}
writeFileSync('profile/dual-counts.json',JSON.stringify(sources))
console.log(sources.map(s=>[s.total,s.duplicates,s.sets.map(t=>t.n)]))
