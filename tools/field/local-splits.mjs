// Local only. First 40 distinct supported documents per source and split.
import {hints} from './hints.mjs'
import {annotate} from '../../agent/agent.js'
import {taskTypes} from '../../agent/contract.js'
import {createReadStream,readFileSync,writeFileSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {createHash} from 'node:crypto'
import {parseCsv} from '../lib/csv.mjs'
const seen=new Set()

const samples=Array.from({length:6},()=>[])
function sample(text,offset){
  if(Array.from(text).length>10000||seen.has(text))return
  seen.add(text)
  const split=createHash('sha256').update(text.normalize('NFKC').replace(/[\s\p{P}\p{N}]/gu,'')).digest()[0]%10
  const group=samples[offset+(split<7?0:split===7?1:2)]
  if(group.length<40)group.push(text)
}
for(const text of parseCsv(readFileSync('profile/data/train.csv','utf8').replace(/^\uFEFF/u,'')).slice(1).flat())sample(text,0)
for await(const line of createInterface({input:createReadStream('profile/data/train.json'),crlfDelay:Infinity})){
  if(line.trim())sample(JSON.parse(line).fact,3)
  if(samples.every(g=>g.length===40))break
}
const results=[]
for(const [index,docs] of samples.entries()){
  const evidence=hints(docs)
  const layers=taskTypes.map(key=>({key,ok:0,items:0,nonempty:0}))
  for(const [i,text] of docs.entries()){
    const response=await annotate({revisionId:crypto.randomUUID(),requestId:crypto.randomUUID(),text,tasks:taskTypes},null,
      {mode:'local',localNlp:evidence[i],useCache:false})
    for(const row of layers){
      const data=response.layers[row.key]
      if(data.status!=='success')continue
      row.ok++
      row.items+=data.result.items.length
      row.nonempty+=Number(data.result.items.length>0)
    }
  }
  results.push({source:index<3?'csv':'json',split:index%3,n:docs.length,layers})
  console.log(index,docs.length,layers.map(l=>l.ok))
}
writeFileSync('frontend/src/field/local-splits.json',JSON.stringify(results,null,2)+'\n')
