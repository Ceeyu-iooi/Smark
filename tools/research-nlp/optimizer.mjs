// Column 10 is the target. The ten predictors are position and count statistics.
function score(x,w){
  let s=0;
  for(let j=0;j<10;j++) s+=x[j]*w[j];
  return s;
}
function rank(docs,w){
  return docs.map(rows=>{
    const order=w ? rows.map(x=>[score(x,w),x[10]]).sort((a,b)=>b[0]-a[0]).map(p=>p[1]) : rows.map(x=>x[10]);
    const first=order.indexOf(1);
    return [order.slice(0,5).reduce((a,b)=>a+b,0)/5, first<0||first>=10?0:1/(1+first),+(first>=0)];
  });
}
function metrics(rows){
  const mean=k=>Number((rows.reduce((sum,x)=>sum+x[k],0)/rows.length).toFixed(6));
  return {documents:rows.length,eligibleDocuments:rows.filter(x=>x[2]).length,precisionAt5:mean(0),mrrAt10:mean(1)};
}
// Resample whole paired documents so both rankers face identical draws.
function interval(base,trained,k){
  let seed=64117;
  const draws=Array.from({length:2000},()=>{
    let delta=0;
    for(let i=0;i<base.length;i++){
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      const j=Math.floor(seed/4294967296*base.length);
      delta+=trained[j][k]-base[j][k];
    }
    return delta/base.length;
  }).sort((a,b)=>a-b);
  return [draws[49],draws[1949]];
}
export function fit({groups,preQuarantineSplits,quarantinedDocuments}){
  const splits=Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v.length]));
  if(!splits.train||!splits.dev||!splits.test) throw Error('Empty partition');
  let weights=Array(10).fill(0),best;
  const epochs=[];
  for(let epoch=1;epoch<=160;epoch++){
    const grad=Array(10).fill(0);
    for(const doc of groups.train){
      for(const x of doc){
        const residual=(1/(1+Math.exp(-score(x,weights)))-x[10])/doc.length;
        for(let j=0;j<10;j++) grad[j]+=x[j]*residual;
      }
    }
    weights=weights.map((v,j)=>v-1.6*(grad[j]/splits.train+(j?0.001*v:0)));
    if(epoch>4 && epoch%4) continue;
    const dev=metrics(rank(groups.dev,weights));
    epochs.push({epoch,dev});
    if(!best || dev.precisionAt5>best.dev.precisionAt5 ||
      (dev.precisionAt5===best.dev.precisionAt5 && dev.mrrAt10>best.dev.mrrAt10)) best={epoch,dev,weights};
  }
  const a=rank(groups.test), b=rank(groups.test,best.weights);
  return {model:{schema:'smark.keyword-prior.v1',weights:best.weights},report:{
    schema:'smark.keyphrase-recurrence.v1',objective:'phrase_recurrence',humanGold:false,
    splits,preQuarantineSplits,quarantinedDocuments,devBaseline:metrics(rank(groups.dev)),epochs,
    selectedEpoch:best.epoch,test:{baseline:metrics(a),trained:metrics(b)},
    paired95:{precisionAt5:interval(a,b,0),mrrAt10:interval(a,b,1)}
  }};
}
