// No paths or free-form text are accepted for remote requests.
import {readFileSync,writeFileSync} from 'node:fs';
import {annotate,adapterVersion} from '../../agent/agent.js';
import {taskTypes} from '../../agent/contract.js';
import {generate,validateProvider} from '../../agent/provider.js';
import {hints} from './hints.mjs';
const cases=[
  ['民事判决书\n原告：贺某3。被告：孟某9。\n本院判决如下：孟某9向贺某3支付750元。',['贺某3','孟某9'],['原告','被告'],'裁判结果·支付'],
  ['民事判决书\n原告：\n朱某7，女。被告：施某2，男。',['朱某7','施某2'],['原告','被告']],
  ['民事判决书\n上诉人：陶某甲。被上诉人：于某乙。',['陶某甲','于某乙'],['上诉人','被上诉人']],
  ['刑事判决书\n被告人：曹某8。被害人：乔某6。',['曹某8','乔某6'],['被告人','被害人']],
  ['民事裁定书\n原告：鲁某。被告：秦某。\n本院裁定如下：准许鲁某撤诉。',['鲁某','秦某'],['原告','被告'],'裁判结果·准许撤诉'],
  ['样本中仅列出邢某、纪某，没有说明两人关系。',['邢某','纪某'],[]],
  ['本页介绍原告和被告的含义。',[],[]],
  ['样本编号为甲组，开馆日期为2031年8月23日。',[],[]]
];
const remote=process.argv.includes('--synthetic');
const config=remote?JSON.parse(readFileSync('profile/runtime/model-providers.json')).providers.find(p=>p.id==='deepseek'):null;
if(remote){
  validateProvider(config);
  if(new URL(config.baseUrl).origin!=='https://api.deepseek.com')throw Error('Invalid provider');
}
const nlp=hints(cases.map(c=>c[0]));
const report={version:adapterVersion,date:new Date().toISOString(),n:cases.length,model:config?.model??null,routes:[]};
for(const mode of remote?['local','hybrid','model']:['local']){
 const run={mode,ms:[],calls:0,layers:taskTypes.map(key=>({key,ok:0,count:0})),scores:{}};
 for(const [i,[text,people,roles,event]] of cases.entries()){
   const start=performance.now();
   const response=await annotate({text,tasks:taskTypes,revisionId:crypto.randomUUID(),requestId:crypto.randomUUID()},mode==='local'?null:config,{
     mode,useCache:false,localNlp:mode==='model'?null:nlp[i],
     providerCall(...args){
       if(!remote||mode==='local'||run.calls>=cases.length)throw Error('Budget');
       run.calls++;return generate(...args);
     }
   });
   run.ms.push(Math.round(performance.now()-start));
   const items=k=>response.layers[k].result?.items??[];
   for(const layer of run.layers){
     layer.ok+=Number(response.layers[layer.key].status==='success');
     layer.count+=items(layer.key).length;
   }
   function tally(key,expected,predicted){
     const score=run.scores[key]??={hit:0,extra:0,miss:0};
     for(const value of predicted){
       const index=expected.indexOf(value);
       if(index<0)score.extra++;
       else{expected.splice(index,1);score.hit++;}
     }
     score.miss+=expected.length;
   }
   const span=item=>item.itemText+'@'+item.spans[0].start;
   const offsets=word=>[...text.matchAll(new RegExp(word,'gu'))].map(m=>word+'@'+Array.from(text.slice(0,m.index)).length);
   tally('person',people.flatMap(offsets),items('ner').filter(x=>x.label==='PERSON').map(span));
   tally('identity',roles.map((r,j)=>offsets(people[j])[0]+'>'+offsets(r)[0]),items('relations').filter(x=>x.label==='诉讼身份').map(x=>span(x.subject)+'>'+span(x.object)));
   tally('decision',event?[event+':'+text.split('\n').at(-1)]:[],items('events').filter(x=>x.label.startsWith('裁判结果·')).map(x=>x.label+':'+x.itemText));
 }
 report.routes.push(run);
 console.log(mode,run.calls,run.scores,run.layers.map(x=>x.ok));
}
writeFileSync('profile/fieldwork/'+adapterVersion+'.json',JSON.stringify(report),{flag:'wx'});
