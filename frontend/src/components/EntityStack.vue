<script setup>
import { computed } from 'vue'
import { entityNames } from '../api.js'
import Plot from '../field/Plot.vue'
const props=defineProps({rows:Array,total:Number})
const option=computed(()=>{
  const docs=[...props.rows].reverse()
  const types=[...new Set(docs.flatMap(row=>Object.keys(row)))]
  const total=docs.map(row=>Object.values(row).reduce((sum,n)=>sum+n,0))
  return {
    color:types.map((_,i)=>['#1dafa5','#5279da','#f5b953','#9c79d7','#ee8564','#69bd85'][i] || 'hsl('+i*137%360+',54%,57%)'),
    grid:{top:28,bottom:docs.length>50?100:74,right:42,left:47},
    xAxis:{type:'category',data:docs.map((_,i)=>'第 '+(i+1)+' 篇')},
    yAxis:[{type:'value',max:100,axisLabel:{formatter:'{value}%'}},
      {type:'value',minInterval:1,splitLine:{show:false},name:'条'}],
    dataZoom:docs.length>50?[{type:'slider',bottom:42,height:18,showDetail:false}]:[],
    legend:{type:'scroll',bottom:8},
    tooltip:{trigger:'axis',confine:true,renderMode:'richText',axisPointer:{type:'shadow'}},
    series:[...types.map(code=>({
      type:'bar',name:entityNames[code]||code,stack:'entities',barMaxWidth:35,barCategoryGap:'12%',
      data:docs.map((row,i)=>total[i] ? (row[code]||0)*100/total[i] : null),
      tooltip:{valueFormatter:n=>n==null?'—':n.toFixed(1)+'%'}
    })),{type:'line',name:'实体条目',data:total,yAxisIndex:1,showSymbol:docs.length<=50,symbolSize:5,
      itemStyle:{color:'#294463',borderColor:'#fff'},lineStyle:{shadowColor:'#fff',shadowBlur:4}}]
  }
})
</script>
<template>
  <template v-if="rows.length">
    <p class="caption muted">显示 {{rows.length}} / {{total}} 篇 · 从旧到新 · 柱形为占比，折线为条目数</p>
    <Plot :option="option"/>
  </template>
  <p v-else>暂无保存记录</p>
</template>
