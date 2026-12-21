import {spawnSync} from 'node:child_process';
import {delimiter,join} from 'node:path';
import {readdirSync,mkdtempSync,rmSync} from 'node:fs';
import {taskTypes} from '../../agent/contract.js';
export function hints(texts) {
  const root='profile/maven-repository';
  const jars=readdirSync(root,{recursive:true}).filter(p=>/(hanlp-portable-1\.8\.6|jackson-(core|annotations|databind)-2\.[\d.]+)\.jar$/.test(p)).map(p=>join(root,p));
  const tmp=mkdtempSync('profile/fieldwork/classes-');
  try {
    const build=spawnSync('javac',['-encoding','UTF-8','-cp',jars.join(delimiter),'-d',tmp,'backend/src/main/java/io/semanote/agent/LocalMentions.java','tools/field/CorpusHints.java']);
    if(build.status) throw Error('Compile failed');
    const input=texts.map(text=>JSON.stringify({action:'annotate',request:{mode:'local',text,tasks:taskTypes}})).join('\n');
    const result=spawnSync('java',['-Xmx768m','-cp',[tmp,...jars].join(delimiter),'io.semanote.agent.CorpusHints'],{input,encoding:'utf8',maxBuffer:96*1024*1024});
    if(result.status!==0)throw Error('HanLP failed');
    const data=result.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line));
    if(data.length!==texts.length||data.some(d=>d.engine!=='hanlp-portable-1.8.6'))throw Error('Missing hints');
    return data;
  }finally{rmSync(tmp,{recursive:true});}
}
