<script setup>
import {computed} from 'vue'
import {PieChart,SankeyChart} from 'echarts/charts'
import {use} from 'echarts/core'
import {entityNames,posNames} from '../api.js'
import Plot from '../field/Plot.vue'
use([PieChart,SankeyChart])
const props=defineProps({rows:Array,flow:Boolean})
const option=computed(()=>{
  const rows=props.rows.filter(([,count])=>count>0)
  const base={xAxis:[],yAxis:[],legend:{show:false},animation:document.documentElement.dataset.motion!=='reduced'&&!matchMedia('(prefers-reduced-motion: reduce)').matches,
    tooltip:{trigger:'item',confine:true,renderMode:'richText'},animationDuration:620}
  if(props.flow){
    const groups=new Map(),links=[]
    for(const [key,value] of rows){
      const source=/^(NOUN|PROPN|VERB|ADJ|NUM|PRON|ADV)$/.test(key)?'实词':/^(PUNCT|SYM|X)$/.test(key)?'符号及其他':'虚词'
      groups.set(source,(groups.get(source)||0)+value)
      links.push({source,target:posNames[key]||key,value})
    }
    for(const [target,value] of groups)links.push({source:'词性',target,value})
    const data=Array.from(new Set(links.flatMap(l=>[l.source,l.target])),name=>({name}))
    return {...base,color:['#ff9163','#308faf','#9c86e4','#e1b358','#3fb99a'],series:[{type:'sankey',data,links,left:6,right:112,top:14,bottom:14,nodeWidth:9,nodeGap:16,layoutIterations:32,
      draggable:true,emphasis:{focus:'adjacency'},lineStyle:{color:'gradient',curveness:.52,opacity:.4},label:{fontSize:12,formatter:p=>p.name+' '+p.value},labelLayout:{moveOverlap:'shiftY'}}]}
  }
  const data=rows.map(([key,value],i)=>({name:entityNames[key]||key,value,itemStyle:{color:{type:'linear',x:0,y:0,x2:0,y2:1,colorStops:[
    {offset:0,color:['#ffcead','#ffe0c6','#ffc6a3'][i%3]},{offset:1,color:['#497dcc','#469eb9','#7774c9'][i%3]}]}}}))
  return {...base,tooltip:{...base.tooltip,formatter:'{b}  {c}  ·  {d}%'},series:[{type:'pie',roseType:'area',minAngle:8,radius:['14%','56%'],data,
    label:{formatter:'{b}\n{d}%',lineHeight:16},labelLine:{length:10,length2:8},labelLayout:{hideOverlap:true},
    selectedMode:'single',itemStyle:{borderColor:'#fff',borderWidth:1.6,borderRadius:3},emphasis:{scaleSize:7,itemStyle:{shadowBlur:20,shadowOffsetY:8,shadowColor:'#26437444'}}}]}
})
</script>
<template><Plot :class="{rose:!flow}" :option="option" :style="{height:flow?Math.max(360,rows.length*26)+'px':'320px'}"/></template><style>
@media(prefers-reduced-motion:no-preference){
  html:not([data-motion=reduced]) .rose{animation:unfoldRose .75s cubic-bezier(.18,.78,.23,1) backwards}
}
@keyframes unfoldRose{from{opacity:0;transform:scale(.86) rotate(-6deg)}}
</style>
