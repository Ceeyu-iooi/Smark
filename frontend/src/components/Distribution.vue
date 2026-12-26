<script setup>
import {computed} from 'vue'
import LayerFlow from "./LayerFlow.vue"
import {PieChart} from 'echarts/charts'
import {use} from 'echarts/core'
import {entityNames} from '../api.js'
import Plot from '../field/Plot.vue'
use([PieChart])
const props=defineProps({rows:Array,flow:Boolean})
const option=computed(()=>{
  const rows=props.rows.filter(([,count])=>count>0)
  const base={xAxis:[],yAxis:[],legend:{show:false},animation:document.documentElement.dataset.motion!=='reduced'&&!matchMedia('(prefers-reduced-motion: reduce)').matches,
    tooltip:{trigger:'item',confine:true,renderMode:'richText'},animationDuration:620}
  const data=rows.map(([key,value],i)=>({name:entityNames[key]||key,value,itemStyle:{color:{type:'linear',x:0,y:0,x2:0,y2:1,colorStops:[
    {offset:0,color:['#ffcead','#ffe0c6','#ffc6a3'][i%3]},{offset:1,color:['#497dcc','#469eb9','#7774c9'][i%3]}]}}}))
  return {...base,tooltip:{...base.tooltip,formatter:'{b}  {c}  ·  {d}%'},series:[{type:'pie',roseType:'area',minAngle:8,radius:['14%','56%'],data,
    label:{formatter:'{b}\n{d}%',lineHeight:16},labelLine:{length:10,length2:8},labelLayout:{hideOverlap:true},
    selectedMode:'single',itemStyle:{borderColor:'#fff',borderWidth:1.6,borderRadius:3},emphasis:{scaleSize:7,itemStyle:{shadowBlur:20,shadowOffsetY:8,shadowColor:'#26437444'}}}]}
})
</script>
<template>
  <LayerFlow v-if="flow" fixed="pos" :statistics="{posLabels:Object.fromEntries(rows)}"/>
  <Plot v-else class="rose" :option="option"/>
</template><style>
@media(prefers-reduced-motion:no-preference){
  html:not([data-motion=reduced]) .rose{animation:unfoldRose .75s cubic-bezier(.18,.78,.23,1) backwards}
}
@keyframes unfoldRose{from{opacity:0;transform:scale(.86) rotate(-6deg)}}
</style>
