<script setup>
import {computed,onMounted,onBeforeUnmount,ref} from "vue";
import {use} from "echarts/core";
import {SankeyChart} from "echarts/charts";
import Plot from "../field/Plot.vue";
import {layerGraph} from "../flowModel.js";
use([SankeyChart]);
const props=defineProps({statistics:Object,fixed:String});
const panel=ref(),width=ref(640);
let resize;
onMounted(()=>{
  resize=new ResizeObserver(([entry])=>{if(entry.contentRect.width)width.value=entry.contentRect.width;});
  resize.observe(panel.value);
});
onBeforeUnmount(()=>resize.disconnect());
const graph=computed(()=>layerGraph(props.statistics,props.fixed));
const height=computed(()=>Math.max(props.fixed?330:406,Math.min(640,graph.value.rowCount*21+84)));
const option=computed(()=>{
  const {names,data,links}=graph.value;
  const compact=width.value<470;
  const right=compact?66:Math.min(115,Math.round(width.value*.19));
  const fontSize=compact||graph.value.rowCount>20?11:12;
  const gap=Math.min(18,Math.max(1,Math.floor((height.value-40)*.78/graph.value.rowCount)));
  const labelWidth=Math.max(40,Math.floor((width.value-right-10)/Math.max(1,graph.value.columns-1))-14);
  // ECharts derives Sankey values from edges only after its default ARIA text is built.
  const description=links.map(({source,target,value})=>names.get(source)+"到"+names.get(target)+" "+value+" 条").join("，");
  return {xAxis:[],yAxis:[],legend:{show:false},aria:{enabled:true,label:{description:"标注分布。"+description}},
    tooltip:{trigger:"item",confine:true,renderMode:"richText",formatter:p=>
      (p.dataType==="edge"?names.get(p.data.source)+" → "+names.get(p.data.target):names.get(p.name))+"  "+p.value+" 条"},
    series:[{type:"sankey",orient:"horizontal",top:15,bottom:15,left:4,right,
      data,links,nodeGap:gap,nodeWidth:compact?6:9,draggable:false,nodeAlign:"left",layoutIterations:40,
      labelLayout:{hideOverlap:true},
      label:{position:"right",distance:2,fontSize,lineHeight:fontSize+3,
        formatter:p=>{
          const value=compact?"":"  "+p.value.toLocaleString();
          const name=names.get(p.name);
          const limit=Math.max(2,Math.floor((Math.min(labelWidth,right-6)-value.length*fontSize*.56)/fontSize));
          const chars=Array.from(name);
          return (chars.length>limit?chars.slice(0,limit-1).join("")+"…":name)+value;
        },
        backgroundColor:"rgba(255,255,255,.84)",color:"#27364d",padding:[1,2],borderRadius:3},
      blur:{itemStyle:{opacity:.6},label:{opacity:.8},lineStyle:{opacity:.14}},
      emphasis:{focus:"adjacency"},lineStyle:{color:"gradient",opacity:.43,curveness:.48}}]};
});
</script>
<template>
  <div ref="panel" class="flow-scroll" tabindex="0" aria-label="标注分支，从左向右展开">
    <Plot :option="option" :style="{width:'100%',height:height+'px'}"/>
  </div>
  <details class="flow-key"><summary>查看分支明细</summary>
    <div v-for="edge in graph.links" :key="edge.target">{{graph.names.get(edge.source)}} → {{graph.names.get(edge.target)}} · {{edge.value.toLocaleString()}}</div>
  </details>
</template>
