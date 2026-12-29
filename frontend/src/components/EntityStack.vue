<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { entityNames } from '../api.js'
import Plot from '../field/Plot.vue'
const props=defineProps({rows:Array,total:Number})
const dark=ref(document.documentElement.dataset.theme==='dark')
let themeObserver
onMounted(()=>{
  themeObserver=new MutationObserver(()=>{dark.value=document.documentElement.dataset.theme==='dark'})
  themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']})
})
onBeforeUnmount(()=>themeObserver?.disconnect())
const option=computed(()=>{
  const docs=[...props.rows].reverse()
  const types=[...new Set(docs.flatMap(row=>Object.keys(row)))]
  const total=docs.map(row=>Object.values(row).reduce((sum,n)=>sum+n,0))
  const lineColor=dark.value?'#8cc0ff':'#294463'
  const lineHalo=dark.value?'#1e1e1e':'#fff'
  return {
    color:types.map((_,i)=>['#1dafa5','#5279da','#f5b953','#9c79d7','#ee8564','#69bd85'][i] || 'hsl('+i*137%360+',54%,57%)'),
    grid:{top:28,bottom:docs.length>50?100:74,right:42,left:47},
    xAxis:{type:'category',data:docs.map((_,i)=>'第 '+(Math.max((props.total||docs.length)-docs.length,0)+i+1)+' 篇'),
      axisLabel:{hideOverlap:true}},
    yAxis:[{type:'value',max:100,axisLabel:{formatter:'{value}%'}},
      {type:'value',minInterval:1,splitLine:{show:false},name:'条'}],
    dataZoom:docs.length>50?[{type:'slider',bottom:43,height:16,showDetail:false,
      startValue:docs.length-50,endValue:docs.length-1,maxValueSpan:49}]:[],
    legend:{type:'scroll',bottom:8},
    tooltip:{trigger:'axis',confine:true,renderMode:'richText',axisPointer:{type:'shadow'}},
    series:[...types.map(code=>({
      type:'bar',name:entityNames[code]||code,stack:'entities',barMaxWidth:35,barCategoryGap:'12%',
      data:docs.map((row,i)=>total[i] ? (row[code]||0)*100/total[i] : null),
      tooltip:{valueFormatter:n=>n==null?'—':n.toFixed(1)+'%'}
    })),{type:'line',name:'实体条目',data:total,yAxisIndex:1,showSymbol:docs.length<=24,symbolSize:5,
      itemStyle:{color:lineColor,borderColor:lineHalo},lineStyle:{color:lineColor,shadowColor:lineHalo,shadowBlur:4}}]
  }
})
</script>
<template>
  <template v-if="rows.length">
    <p class="caption muted entity-count" aria-label="有实体的已保存文本">{{ rows.length > 50 ? '共 '+rows.length+' 篇 · 滑动查看' : '显示 '+rows.length+' / '+total+' 篇' }}</p>
    <Plot :option="option"/>
  </template>
  <p v-else class="caption muted">暂无已保存的实体结果。</p>
</template>
