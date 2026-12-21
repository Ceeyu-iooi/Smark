import {readFile,mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {features} from './features.mjs';
import {fit} from './optimizer.mjs';
const csv=await readFile('profile/data/train.csv','utf8');
const {report,model}=fit(features(csv));
await mkdir('profile/research',{recursive:true});
const dir=await mkdtemp('profile/research/recurrence-');
for(const [name,value] of Object.entries({report,model}))
  await writeFile(dir+'/'+name+'.json',JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});
console.log(dir,report.selectedEpoch,report.test,report.paired95);
