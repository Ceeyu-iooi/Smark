import {readFileSync,writeFileSync} from 'node:fs'
const data=JSON.parse(readFileSync('profile/dual-counts.json'))
// Full batch logistic regression on grouped sufficient statistics.
const features=i=>[1,...Array.from({length:5},(_,k)=>(i>>k)&1)]
const weights=Array(6).fill(0)
function measure(counts,gradient,cut=.5){
  let tp=0,fp=0,fn=0,n=0,loss=0
  for(let i=0;i<32;i++){
    const x=features(i),p=1/(1+Math.exp(-x.reduce((a,v,j)=>a+v*weights[j],0)))
    const [neg,pos]=counts.slice(i*2,i*2+2)
    if(p>cut){tp+=pos;fp+=neg}else fn+=pos
    loss-=pos*Math.log(p)+neg*Math.log(1-p)
    if(gradient)x.forEach((v,j)=>gradient[j]+=v*(p*(neg+pos)-pos))
    n+=neg+pos
  }
  return {n,tp,fp,fn,loss:+(loss/n).toFixed(5)}
}
const training=data[0].sets[0].counts.map((v,i)=>v+data[1].sets[0].counts[i])
const history=[]
for(let epoch=0;epoch<=120;epoch++){
  const gradient=weights.map(()=>0)
  measure(training,gradient)
  if(epoch%10===0)history.push({epoch,validation:data.map(s=>measure(s.sets[1].counts))})
  if(epoch<120)gradient.forEach((v,i)=>weights[i]-=3*v/training.reduce((a,b)=>a+b))
}
const quality=cut=>{
  const scores=data.map(s=>measure(s.sets[1].counts,null,cut))
  return scores.reduce((sum,{tp,fp,fn})=>sum+2*tp/(2*tp+fp+fn),0)
}
const cutoff=Array.from({length:49},(_,i)=>(i+2)/100).sort((a,b)=>quality(b)-quality(a))[0]
const sources=data.map(({sets,...source})=>({...source,sizes:sets.map(t=>t.n),test:measure(sets[2].counts,null,cutoff)}))
console.log(weights,sources)
writeFileSync('frontend/src/field/currency.json',JSON.stringify({history,sources},null,2)+'\n')
writeFileSync('agent/currencyWeights.json',JSON.stringify({cutoff,weights:weights.map(v=>+v.toFixed(7))})+'\n')
