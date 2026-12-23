// Publish aggregate counters only. Never include sample text or individual traces.
import {readFileSync,writeFileSync} from 'node:fs'
const rounds=['before','after'].map(round=>JSON.parse(readFileSync('profile/probe-'+round+'.json')))
const results=rounds.map(({calls,rows})=>({
  calls,
  groups:['csv','json'].flatMap(source=>['local','model'].map(mode=>{
    const set=rows.filter(r=>r.source===source&&r.mode===mode)
    if(set.length!==6||[0,1,2].some(split=>set.filter(r=>r.split===split).length!==2))throw Error('Incomplete run')
    return {
      source,mode,n:set.length,hits:set.reduce((a,b)=>a+b.hits,0),expected:set.reduce((a,b)=>a+b.expected,0),
      ok:set[0].layers.map((_,i)=>set.filter(r=>r.layers[i]!=null).length),
      count:set[0].layers.map((_,i)=>set.reduce((s,r)=>s+(r.layers[i]??0),0))
    }
  }))
}))
writeFileSync('frontend/src/field/probes.json',JSON.stringify(results,null,2)+'\n')
