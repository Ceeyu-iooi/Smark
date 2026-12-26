<script setup>
import {computed,ref} from "vue";
import {use} from "echarts/core";
import {SankeyChart} from "echarts/charts";
import {layerEntries} from "../dashboardModel.js";
import Plot from "../field/Plot.vue";
import {taskNames,entityNames,posNames} from "../api.js";
use([SankeyChart]);
const props=defineProps({statistics:Object,fixed:String});
const focus=ref(props.fixed||"");
const palette=["#19b294","#4781dc","#f39942","#9265dc","#e4526b","#00aacb","#86b140"];
const groupFor=code=>/^(ADJ|NOUN|PROPN|VERB|NUM|PRON|ADV)$/.test(code)?"实词":
  /^(PUNCT|SYM|X)$/.test(code)?"符号及其他":"虚词";

// Allocate a separate node for each path, even when two layers share a caption.
const graph=computed(()=>{
  const data=[],links=[],names=new Map(),rowsPerLevel=[];
  function node(name,caption,depth,color){
    names.set(name,caption);
    rowsPerLevel[depth]=(rowsPerLevel[depth]||0)+1;
    data.push({name,depth,itemStyle:{color}});
  }
  function link(source,target,value){links.push({source,target,value});}
  const stats=props.statistics;
  const selected=props.fixed || (stats.itemCounts[focus.value]?focus.value:"");
  const depth=selected?0:1;
  if(!selected)node("root","图中标注",0,palette[0]);
  const tasks=selected?[[selected,stats.itemCounts?.[selected]]]:layerEntries(stats);
  for(const [task,count] of tasks){
    node(task,taskNames[task],depth,palette[selected?0:data.length%palette.length]);
    if(!selected)link("root",task,count);
    const labels=task==="pos"?stats.posLabels:task==="ner"?stats.entityLabels:null;
    const rows=Object.entries(labels||{}).filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]);
    const groups=task==="pos"?Object.entries(Object.groupBy(rows,([code])=>groupFor(code))):[[task,rows]];
    for(const [group,children] of groups){
      if(task==="pos"){
        node(group,group,depth+1,palette[data.length%palette.length]);
        link(task,group,children.reduce((n,row)=>n+row[1],0));
      }
      for(const [key,value] of children){
        const id=task+"-"+key;
        node(id,(task==="pos"?posNames:entityNames)[key]||key,depth+(task==="pos"?2:1),palette[data.length%palette.length]);
        link(group,id,value);
      }
    }
  }
  return {names,data,links,rowCount:Math.max(...rowsPerLevel)};
});
const option=computed(()=>{
  const {names,data,links}=graph.value;
  // ECharts derives Sankey values from edges only after its default ARIA text is built.
  const description=links.map(({source,target,value})=>names.get(source)+"到"+names.get(target)+" "+value+" 条").join("，");
  return {xAxis:[],yAxis:[],legend:{show:false},aria:{enabled:true,label:{description:"标注分布。"+description}},
    tooltip:{trigger:"item",confine:true,renderMode:"richText",formatter:p=>
      (p.dataType==="edge"?names.get(p.data.source)+" → "+names.get(p.data.target):names.get(p.name))+"  "+p.value+" 条"},
    series:[{type:"sankey",orient:"horizontal",top:12,bottom:12,left:6,right:128,
      data,links,nodeGap:19,nodeWidth:10,draggable:false,nodeAlign:"left",layoutIterations:32,
      label:{position:"right",fontSize:12,lineHeight:16,formatter:p=>names.get(p.name)+"  "+p.value.toLocaleString(),
        backgroundColor:"rgba(255,255,255,.88)",color:"#182238",padding:[1,3],borderRadius:4},
      blur:{itemStyle:{opacity:.6},label:{opacity:.8},lineStyle:{opacity:.14}},
      emphasis:{focus:"adjacency"},lineStyle:{color:"gradient",opacity:.48,curveness:.52}}]};
});
</script>
<template>
  <div v-if="!fixed" class="flow-tabs">
    <button v-for="key in ['', 'pos','ner']" :key="key" :disabled="!!key&&!statistics.itemCounts[key]"
      :aria-pressed="focus===key" @click="focus=key">{{taskNames[key]||'全部图层'}}</button>
  </div>
  <div class="flow-scroll" tabindex="0" aria-label="标注分支，从左向右展开">
    <Plot :option="option" :style="{minWidth:fixed||focus?'400px':'524px',height:Math.max(fixed?330:380,graph.rowCount*26+32)+'px'}"/>
  </div>
  <details class="flow-key"><summary>查看分支明细</summary>
    <div v-for="edge in graph.links" :key="edge.target">{{graph.names.get(edge.source)}} → {{graph.names.get(edge.target)}} · {{edge.value.toLocaleString()}}</div>
  </details>
</template>
