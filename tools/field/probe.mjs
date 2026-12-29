// Only a closed vocabulary, pseudonyms and fixed amounts can reach the provider.
import {createReadStream,readFileSync,writeFileSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {createHash} from 'node:crypto'
import {parseCsv} from '../lib/csv.mjs'
import {annotate} from '../../agent/agent.js'
import {generate} from '../../agent/provider.js'
import {taskTypes} from '../../agent/contract.js'
import {hints} from './hints.mjs'
if(process.env.SMARK_ALLOW_ALIYUN_PROBE!=='yes')throw Error('Explicit authorization required')
const round=process.argv[2]
if(!['before','after'].includes(round))throw Error('Choose a round')
const config=JSON.parse(readFileSync('profile/runtime/model-providers.json')).providers.find(p=>p.id==='aliyun')
if(!/^https:\/\/[\w-]+\.cn-beijing\.maas\.aliyuncs\.com\//.test(config.baseUrl)||config.model!=='deepseek-v4.1-flash')throw Error('Provider mismatch')
const samples=[],seen=new Set()
function take(text,source){
 const bucket=createHash('sha256').update(text.normalize('NFKC').replace(/[\s\p{P}\p{N}]/gu,'')).digest()[0]%10
 const split=bucket<7?0:bucket===7?1:2
 if(samples.filter(r=>r.source===source&&r.split===split).length>=2)return
 const clause=text.match(/[^。；\n]{0,55}(?:\d[\d,，.]{1,12}|[壹贰叁伍拾万]{2,})万?元[^。；\n]{0,30}/u)?.[0]
 if(!clause)return
 const safe=clause.replace(/人民币|原告|被告人?|借款|偿还|现金|支付|本金|利息|归还|借条|借给|借得|收到|盗窃|罚金|价值|共计|诈骗|购买|骗取|返还|赔偿|转账|判令|交付|余元|元|向|从|将|在|于|的|及|和|给|共|为|[，、：；]|[\d,，.]+万?元|[壹贰叁伍拾万]+元|./gu,v=>/^[\d,，.]+万?元$/u.test(v)?(v.includes('，')?'8，600元':'560元'):/^[壹贰叁伍拾万]+元$/u.test(v)?'伍佰元':v.length===1&&!/^[元向从将在于的及和给共为，、：；]$/u.test(v)?'□':v).replace(/□+/gu,'某甲')
 if(seen.has(safe)||!safe.includes('元'))return
 seen.add(safe);samples.push({text:safe+'。',source,split})
}
for(const t of parseCsv(readFileSync('profile/data/train.csv','utf8').replace(/^\uFEFF/u,'')).slice(1).flat())take(t,'csv')
for await(const l of createInterface({input:createReadStream('profile/data/train.json'),crlfDelay:Infinity})){
 take(JSON.parse(l).fact,'json')
 if(samples.length===12)break
}
if(samples.length!==12)throw Error("Incomplete sample")
const local=hints(samples.map(r=>r.text))
const rows=[]
let calls=0
const send=globalThis.fetch
globalThis.fetch=(url,options)=>{
 // <=12 calls/round, 60k input bytes and 8192 generated tokens per call.
 if(++calls>12||Buffer.byteLength(options.body)>60000||!(JSON.parse(options.body).max_tokens<=8192))throw Error('Budget')
 return send(url,{...options,redirect:'error'})
}
async function evaluate(i){
 const {text,source,split}=samples[i]
 for(const mode of ['local','model']){
 const result=await annotate({text,tasks:taskTypes,revisionId:crypto.randomUUID(),requestId:crypto.randomUUID()},mode==='local'?null:config,{
 mode,useCache:false,localNlp:mode==='local'?local[i]:null,providerCall:mode==='model'?generate:()=>{throw Error('local')}})
 const layers=taskTypes.map(k=>result.layers[k]?.status==='success'?result.layers[k].result.items.length:null)
 const amounts=[...text.matchAll(/8，600元|560元|伍佰元/gu)]
 const found=result.layers.ner?.result?.items??[]
 const hits=amounts.filter(m=>found.some(x=>x.label==='MONEY'&&x.spans[0].start<=m.index&&x.spans[0].end===m.index+m[0].length)).length
 rows.push({source,split,mode,i,layers,expected:amounts.length,hits})
 writeFileSync('profile/probe-'+round+'.json',JSON.stringify({calls,rows}))
 console.log(mode,i,layers.filter(x=>x!==null).length,calls)
 }
}
for(let i=0;i<samples.length;i+=2)await Promise.all([evaluate(i),evaluate(i+1)])
