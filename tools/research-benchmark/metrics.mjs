import { positions } from '../../agent/contract.js';
const observed = ranges => (ranges||[]).map(({start,end})=>[start,end]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
function expectedSpan(text,reference){
  const [needle,n]=Array.isArray(reference)?reference:[reference,0];
  const starts=positions(text,needle);
  if(typeof needle!=='string'||!needle ||!Number.isSafeInteger(n)||starts[n]===undefined)
    throw Error('Invalid fixture span or occurrence.');
  if(!Array.isArray(reference)&&starts.length!==1)throw Error('Ambiguous fixture span; provide occurrence.');
  return [[starts[n],starts[n]+Array.from(needle).length]];
}
const fingerprint = (task,label,span,subject,object) => JSON.stringify(task==='relations'?[label,subject,object]:[label,span]);
export function keysFromGold(task,text,gold) {
  return gold.map(item=>fingerprint(task,item.label??'',item.span ? expectedSpan(text,item.span):null,item.subject ? expectedSpan(text,item.subject):null,item.object ? expectedSpan(text,item.object):null));
}
export function keysFromPrediction(task,items) {
  const out=[];
  for(const item of items){
    if(task==='relations')out.push(fingerprint(task,item.label,null,observed(item.subject.spans),observed(item.object.spans)));
    else for(const span of observed(item.spans))out.push(fingerprint(task,item.label??'',[span]));
  }
  return out;
}
// Multiset matching prevents duplicate predictions from receiving duplicate credit.
export function countExact(expected,predicted){
  const truth=new Map();
  for(const key of expected)truth.set(key,1+(truth.get(key)||0));
  let tp=0;
  for(const key of predicted)if(truth.get(key)>0){tp++;truth.set(key,truth.get(key)-1);}
  return {tp,fp:predicted.length-tp,fn:expected.length-tp};
}
const ratio=(a,b)=>b ? a/b : null;
export function rates({tp,fp,fn}){return {tp,fp,fn,precision:ratio(tp,tp+fp),recall:ratio(tp,tp+fn),f1:ratio(2*tp,2*tp+fp+fn)};}
export function newLayer(){return {requested:0,succeeded:0,failed:0,abstained:0,items:0,goldDocuments:0,localFallback:0,errors:{},micro:null};}
export function recordLayer(stats,task,fixture,layer,fallback=false){
  stats.requested++;
  const items=layer?.status==='success'?layer.result.items:[];
  if(layer?.status==='success')stats.succeeded++;
  else{
    stats.failed++;
    const code=layer?.error?.code||'missingLayer';
    // Only local error identifiers, never arbitrary messages from a provider.
    const safe=/^[a-zA-Z][a-zA-Z0-9]{0,55}$/u.test(code)?code:'invalidAnnotation';
    if(safe==='localNoEvidence')stats.abstained++;
    stats.errors[safe]=(stats.errors[safe]||0)+1;
  }
  if(fallback)stats.localFallback++;
  stats.items+=items.length;
  if(!Object.hasOwn(fixture.gold||{},task))return;
  stats.goldDocuments++;
  const counts=countExact(keysFromGold(task,fixture.text,fixture.gold[task]),keysFromPrediction(task,items));
  const old=stats.micro;
  stats.micro=rates(Object.fromEntries(['tp','fp','fn'].map(k=>[k,counts[k]+(old?.[k]||0)])));
}
export function quantile(values,p){if(!values.length)return null;return Math.round(100*values.toSorted((a,b)=>a-b)[Math.ceil(p*values.length)-1])/100;}
