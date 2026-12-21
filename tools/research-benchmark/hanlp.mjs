import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const production = fileURLToPath(new URL('../../backend/src/main/java/io/semanote/agent/LocalMentions.java',import.meta.url));
const adapter = fileURLToPath(new URL('HanlpBenchmark.java',import.meta.url));
async function classpath() {
  if(process.env.SMARK_BENCH_JAVA_CP) return process.env.SMARK_BENCH_JAVA_CP;
  const root=process.env.SMARK_MAVEN_REPO || join(homedir(),'.m2','repository');
  const jars=[join(root,'com/hankcs/hanlp/portable-1.8.6/hanlp-portable-1.8.6.jar')];
  for(const artifact of ['jackson-core','jackson-databind','jackson-annotations']){
    const dir=join(root,'com/fasterxml/jackson/core',artifact);
    const versions=(await readdir(dir)).filter(v=>/^2\.\d+(?:\.\d+)?$/.test(v)).sort((a,b)=>b.localeCompare(a,'en',{numeric:true}));
    let filename;
    for(const version of versions){
      const name=artifact+'-'+version+'.jar';
      if((await readdir(join(dir,version))).includes(name)){filename=join(dir,version,name);break;}
    }
    if(!filename)throw Error('Missing benchmark dependency: '+artifact);
    jars.push(filename);
  }
  return jars.join(delimiter);
}
export async function computeHints(requests) {
  const cp=await classpath(), directory=await mkdtemp(join(tmpdir(),'smark-bench-'));
  try {
    const compile=spawnSync('javac',['-encoding','UTF-8','-cp',cp,'-d',directory,production,adapter],{windowsHide:true,timeout:60000});
    if(compile.status!==0)throw Error('Cannot compile the production HanLP adapter; check Java 21 and SMARK_BENCH_JAVA_CP.');
    const input=requests.map(request=>JSON.stringify({action:'annotate',remoteConsent:false,request:{...request,mode:'local'}})).join('\n')+'\n';
    const child=spawnSync('java',['-Xmx768m','-Dfile.encoding=UTF-8','-cp',directory+delimiter+cp,'io.semanote.agent.HanlpBenchmark'],{input,encoding:'utf8',timeout:300000,maxBuffer:64*1024*1024,windowsHide:true});
    // Library diagnostics and rows are never logged: they may contain source material.
    if(child.status!==0)throw Error('Offline HanLP adapter failed; check memory, classpath and runtime.');
    const list=child.stdout.trim().split(/\r?\n/u).map(line=>JSON.parse(line));
    if(list.length!==requests.length)throw Error('Incomplete HanLP response.');
    return list;
  }finally{await rm(directory,{recursive:true,force:true});}
}
