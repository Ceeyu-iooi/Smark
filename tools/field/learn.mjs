// Node stdin accepts numeric records only. Test labels never participate in selection.
import {readFileSync} from 'node:fs';
const {groups:[train,dev,test],sizes}=JSON.parse(readFileSync(0,'utf8'));
let weights=Array(12).fill(0);
const predict=x=>1/(1+Math.exp(-weights.reduce((sum,w,i)=>sum+w*x[i],0)));
function evaluate(rows){
  let hit=0,extra=0,miss=0,loss=0;
  for(const x of rows){
    const y=x[12],p=predict(x);
    loss-=Math.log(Math.max(1e-12,y?p:1-p));
    if(p>=.5) y?hit++:extra++;
    else if(y)miss++;
  }
  return {hit,extra,miss,loss:+(loss/rows.length).toFixed(6),n:rows.length};
}
const curve=[];
let best;
for(let step=1;step<=320;step++){
  const grad=weights.map(()=>0);
  for(const x of train){
    const err=predict(x)-x[12];
    for(let i=0;i<12;i++)grad[i]+=err*x[i];
  }
  weights=weights.map((w,i)=>w-2*(grad[i]/train.length+.0002*w));
  if(step<=4||step%8===0){
    const point={step,train:evaluate(train),dev:evaluate(dev)};
    curve.push(point);
    if(!best||point.dev.loss<best.loss)best={weights,step,loss:point.dev.loss};
  }
}
weights=best.weights;
console.log(JSON.stringify({weights,metrics:{sizes,curve,step:best.step,test:evaluate(test)}}));
