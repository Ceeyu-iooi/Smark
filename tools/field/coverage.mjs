import {sample} from './prepare.mjs';
import {hints} from './hints.mjs';
import {annotate} from '../../agent/agent.js';
import {taskTypes} from '../../agent/contract.js';
import {writeFileSync} from 'node:fs';
const layers=taskTypes.map(key=>({key,ok:0,items:0,nonempty:0}));
const cases=sample.filter(text=>Array.from(text).length<=10000);
const evidence=hints(cases);
for(const [i,text] of cases.entries()){
  const response=await annotate({revisionId:crypto.randomUUID(),requestId:crypto.randomUUID(),text,tasks:taskTypes},null,
    {mode:'local',localNlp:evidence[i],useCache:false});
  for(const row of layers){
    const data=response.layers[row.key];
    if(data.status!=='success')continue;
    row.ok++;
    row.items+=data.result.items.length;
    row.nonempty+=Number(data.result.items.length>0);
  }
}
console.log(cases.length,layers);
writeFileSync('frontend/src/field/coverage.json',JSON.stringify({documents:cases.length,layers},null,2)+'\n');
