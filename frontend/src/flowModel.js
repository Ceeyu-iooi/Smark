import {taskNames,entityNames,labelNames,posNames} from "./api.js";
import {layerEntries} from "./dashboardModel.js";

const palette=["#268e83","#5885c9","#ab8058","#8973bf","#489890","#b66c83","#76914e","#5179a2","#ba8952","#628784"];
const groupFor=code=>/^(ADJ|NOUN|PROPN|VERB|NUM|PRON|ADV)$/.test(code)?"实词":
  /^(PUNCT|SYM|X)$/.test(code)?"符号及其他":"虚词";

// Keep the existing overview denominator (segmentation is the basis of POS).
// Scope identifiers by layer: OTHER in two layers represents two different leaves.
export function layerGraph(stats,fixed){
  const data=[],links=[],names=new Map(),levels=[];
  function node(name,caption,depth,color){
    names.set(name,caption);
    levels[depth]=(levels[depth]||0)+1;
    data.push({name,depth,itemStyle:{color,borderWidth:0}});
  }
  function link(source,target,value){links.push({source,target,value});}
  const depth=fixed?0:1;
  if(!fixed)node("root","标注",0,palette[0]);
  const layers=fixed?[[fixed,0]]:layerEntries(stats).sort((a,b)=>b[1]-a[1]);
  for(const [task,count] of layers){
    const color=palette[(Object.keys(taskNames).indexOf(task)+1)%palette.length];
    node(task,taskNames[task],depth,color);
    if(!fixed)link("root",task,count);
    const labels=stats.layerLabels?.[task]??(task==="pos"?stats.posLabels:task==="ner"?stats.entityLabels:null);
    const rows=Object.entries(labels||{}).filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]);
    const display=task==="pos"?posNames:task==="ner"?entityNames:["events","relations"].includes(task)?{}:labelNames;
    const groups=task==="pos"?Object.entries(Object.groupBy(rows,([code])=>groupFor(code))):[[task,rows]];
    for(const [group,children] of groups){
      if(task==="pos"){
        node(group,group,depth+1,palette[(data.length+1)%palette.length]);
        link(task,group,children.reduce((n,row)=>n+row[1],0));
      }
      for(const [key,value] of children){
        const id=task+"-"+key;
        node(id,Object.hasOwn(display,key)?display[key]:key,depth+(task==="pos"?2:1),palette[data.length%palette.length]);
        link(group,id,value);
      }
    }
  }
  return {names,data,links,rowCount:Math.max(...levels),columns:levels.length};
}
