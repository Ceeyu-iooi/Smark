import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve,dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { annotate,adapterVersion } from '../../agent/agent.js';
import { validateResponse,taskTypes } from '../../agent/contract.js';
import { generate,readJson,runtimeRoot,validateProvider } from '../../agent/provider.js';
import { fixtures } from './fixtures.mjs';
import { computeHints } from './hanlp.mjs';
import { newLayer,quantile,recordLayer } from './metrics.mjs';
import { parseCsv } from '../lib/csv.mjs';
import { docKey,splitForKey,normalizeDocument,quarantineKeys } from '../research-corpus/audit.mjs';

const digest=s=>createHash('sha256').update(s).digest('hex');
const modes=['local','hybrid','model'];
export function options(args){
  const {values:v}=parseArgs({args,options:{corpus:{type:'string'},limit:{type:'string'},out:{type:'string'},'remote-synthetic':{type:'boolean'},'app-profile':{type:'boolean'},'max-calls':{type:'string'}}});
  if(v.corpus&&v['remote-synthetic'])throw Error('Restricted corpus is local-only; remote is permitted only for built-in synthetic fixtures.');
  if(v.out && (!v.out.endsWith('.json') || (v.corpus && resolve(v.corpus)===resolve(v.out))))throw Error('Report output must be a separate .json file.');
  const limit=Number(v.limit||24),maxCalls=Number(v['max-calls']||32);
  if(!Number.isInteger(limit)||limit<1||limit>64)throw Error('Limit must be 1..64.');
  if(!Number.isInteger(maxCalls)||maxCalls<1||maxCalls>64)throw Error('Maximum external attempts must be 1..64.');
  return {...v,limit,maxCalls};
}
export function selectDev(csv,limit){
  const [header,...rows]=parseCsv(csv.replace(/^\uFEFF/u,''));
  if(header?.join('/')!=='案件A/案件B/案件C')throw Error('Unexpected source schema.');
  const docs=new Map(),keyCache=new Map();
  for(const row of rows){
    if(row.length!==3)throw Error('Invalid column count.');
    for(const text of row){
      if(!normalizeDocument(text))throw Error('Empty document.');
      if(!keyCache.has(text))keyCache.set(text,docKey(text));
      const key=keyCache.get(text);
      if(splitForKey(key)==='dev'&&!docs.has(key))docs.set(key,text);
    }
  }
  const {excluded}=quarantineKeys(keyCache.keys());
  const kept=[...docs.keys()].filter(key=>!excluded.has(key)).sort().slice(0,limit);
  if(!kept.length)throw Error('No development documents available.');
  return kept.map(key=>({id:key,text:docs.get(key)}));
}
async function main(){
  const args=options(process.argv.slice(2)), external=args['remote-synthetic']===true;
  let config=null;
  if(external){
    if(args['app-profile']){
      const settings=await readJson(resolve(runtimeRoot,'model-providers.json'),{providers:[]});
      config=settings.providers?.find(p=>p.id==='deepseek');
      if(!config || !/^https:\/\/api\.deepseek\.com(?:\/v1)?\/?$/u.test(config.baseUrl))throw Error('Named official DeepSeek provider is not configured; no fallback.');
    }else config={id:'deepseek',model:process.env.SMARK_BENCH_DEEPSEEK_MODEL,baseUrl:'https://api.deepseek.com/v1',apiKey:process.env.SMARK_BENCH_DEEPSEEK_KEY,timeoutSeconds:90,maxOutputTokens:4096};
    validateProvider(config);
  }
  const corpus=args.corpus?await readFile(args.corpus):null;
  const cases=corpus?selectDev(new TextDecoder('utf-8',{fatal:true}).decode(corpus),args.limit):fixtures;
  for(const {text} of cases)if(Array.from(text).length>10000)throw Error('Selected document exceeds the production 10,000-code-point limit; not silently truncated.');
  const requests=cases.map(({text})=>({requestId:randomUUID(),revisionId:randomUUID(),text,tasks:taskTypes}));
  const hints=await computeHints(requests);
  if(hints.some(h=>h.nlp?.engine!=='hanlp-portable-1.8.6'))throw Error('HanLP did not report ready; refusing to label this a measured HanLP run.');
  let attempts=0,stopped=null;
  const report={
    schemaVersion:1,corpusName:corpus?'课程语料 · 开发集':'原创司法与对照短文',
    evidenceKind:corpus?'unlabelled-local':'synthetic-labelled',split:corpus?'dev':'fixed-synthetic-probes',
    datasetFingerprint:corpus?null:digest(JSON.stringify(cases)),generatedAt:new Date().toISOString(),engineVersion:adapterVersion,
    documents:cases.length,selection:corpus?'去重开发集 SHA-256 序前 '+cases.length+' 篇；盲测集未打开':'全部固定原创探针；不是独立人工评审',
    latencyScope:'单文书 HanLP 提取与 Node 标注耗时之和；不含编译、网络服务、数据库或 UI；纯模型不运行 HanLP。外部模型请求时间计入 Node。',
    matching:'Unicode 码点严格匹配。实体按类型与区间、关系按类型和有向两端区间、事件按类型和证据区间（不含角色）、错误按类型与区间。空分母不计；金标阳性文书的失败仍计漏报。',
    modes:{}
  };
  for(const mode of modes){
    const source={local:'生产 HanLP + Node 本地规则（不含服务器 UIE）',hybrid:'生产 HanLP + DeepSeek（不含服务器 UIE）',model:'DeepSeek API，无本地候选'}[mode];
    if(mode!=='local'&&(!external||stopped)){report.modes[mode]={measurement:'not-run',source,modelVersion:null,...(stopped?{reason:stopped}:{})};continue;}
    const entry={measurement:'measured',source,modelVersion:mode==='local'?'hanlp-portable-1.8.6':config.model,documents:cases.length,requestedLayers:0,successLayers:0,networkCalls:0,latencyMs:{},layers:Object.fromEntries(taskTypes.map(t=>[t,newLayer()]))};
    const elapsed=[],before=attempts,resolvedModels=new Set(),usage={promptTokens:0,completionTokens:0,reportedCalls:0};let replies=0;
    for(let i=0;i<cases.length;i++){
      if(mode!=='local' && attempts>=args.maxCalls){stopped='benchmarkCallLimit';break;}
      const req={...requests[i],requestId:randomUUID(),mode},start=performance.now();
      const result=await annotate(req,mode==='local'?null:config,{mode,localNlp:mode==='model'?null:hints[i].nlp,useCache:false,
        providerCall:async (...a)=>{
          if(!external||corpus||mode==='local')throw Error('Disabled external provider.');
          if(attempts>=args.maxCalls){stopped='benchmarkCallLimit';throw Object.assign(Error('Synthetic call budget reached.'),{code:stopped});}
          if(stopped)throw Object.assign(Error('Provider circuit open.'),{code:stopped});
          attempts++;
          try{
            const reply=await generate(...a);replies++;
            if(reply.log.resolvedModel)resolvedModels.add(reply.log.resolvedModel);
            if(Number.isSafeInteger(reply.log.promptTokens)&&Number.isSafeInteger(reply.log.completionTokens)){
              usage.reportedCalls++;usage.promptTokens+=reply.log.promptTokens;usage.completionTokens+=reply.log.completionTokens;
            }
            return reply;
          }catch(e){
            if(['providerAuthentication','providerRateLimited','providerHttpError','providerUnavailable','invalidEndpoint','providerTimeout'].includes(e.code))stopped=e.code;
            throw e;
          }
        }});
      validateResponse(req,result);
      // Do not turn a circuit stop into a measured empty answer for a new document.
      if(stopped)break;
      elapsed.push(performance.now()-start+(mode==='model'?0:hints[i].durationMs));
      for(const task of taskTypes){
        recordLayer(entry.layers[task],task,cases[i],result.layers[task],result.execution.localFallbackLayers?.includes(task));
        entry.requestedLayers++; if(result.layers[task].status==='success')entry.successLayers++;
      }
    }
    entry.networkCalls=attempts-before;
    if(mode!=='local' && !replies){
      report.modes[mode]={measurement:'not-run',source,modelVersion:config.model,networkCalls:entry.networkCalls,providerReplies:0,reason:stopped||'noValidProviderReplies'};
      continue;
    }
    entry.documents=entry.requestedLayers/taskTypes.length;
    if(mode!=='local'){entry.resolvedModels=[...resolvedModels];entry.providerReplies=replies;entry.tokenUsage=usage.reportedCalls?usage:null;if(stopped)entry.stoppedReason=stopped;}
    entry.latencyMs={p50:quantile(elapsed,.5),p95:quantile(elapsed,.95)};
    report.modes[mode]=entry;
  }
  const serialized=JSON.stringify(report,null,2)+'\n';
  if(args.out){await mkdir(dirname(resolve(args.out)),{recursive:true});await writeFile(args.out,serialized);}
  else process.stdout.write(serialized);
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await main();
