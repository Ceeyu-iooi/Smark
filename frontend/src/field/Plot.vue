<script setup>
import {onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {init,use} from 'echarts/core'
import {LineChart,BarChart,HeatmapChart,BoxplotChart} from 'echarts/charts'
import {GridComponent,TooltipComponent,LegendComponent,VisualMapComponent,AriaComponent,DataZoomComponent} from 'echarts/components'
import {SVGRenderer} from 'echarts/renderers'
use([GridComponent,TooltipComponent,LegendComponent,VisualMapComponent,AriaComponent,DataZoomComponent,
  LineChart,BarChart,HeatmapChart,BoxplotChart,SVGRenderer])
const props=defineProps({option:Object})
const target=ref(null)
let chart,resize,theme
function paint(){
  if(!chart)return
  const css=getComputedStyle(target.value)
  const color=css.color
  const muted=css.getPropertyValue('--color-border').trim()
  const axis={axisLabel:{color},splitLine:{lineStyle:{color:muted}},axisLine:{show:false},axisTick:{show:false}}
  const {xAxis,yAxis,legend,...rest}=props.option
  // Keep empty axis lists for pie and Sankey series.
  const styled = value => Array.isArray(value) ? value.map(item=>({...axis,...item})) : {...axis,...value}
  const mergedLegend = {
    bottom:0,
    ...(legend||{}),
    textStyle:{color,...(legend?.textStyle||{})},
    pageTextStyle:{color,...(legend?.pageTextStyle||{})},
    pageIconColor:legend?.pageIconColor||color,
    pageIconInactiveColor:legend?.pageIconInactiveColor||muted,
  }
  chart.setOption({
    animation:false,aria:{enabled:true},color:['#208978','#5179c7','#ce7733'],
    textStyle:{color,fontFamily:css.fontFamily},legend:mergedLegend,
    tooltip:{trigger:'axis',confine:true,renderMode:'richText'},
    grid:{top:24,left:52,right:24,bottom:60},
    xAxis:styled(xAxis),yAxis:styled(yAxis),...rest
  },true)
}
watch(()=>props.option,paint)
onMounted(()=>{
  chart=init(target.value,null,{renderer:'svg'})
  resize=new ResizeObserver(()=>{
    if(chart && (chart.getWidth()!==target.value.clientWidth || chart.getHeight()!==target.value.clientHeight)) chart.resize()
  })
  resize.observe(target.value)
  theme=new MutationObserver(paint)
  theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-material']})
  paint()
})
onBeforeUnmount(()=>{resize?.disconnect();theme?.disconnect();chart?.dispose();chart=null})
</script>
<template><div class="plot" ref="target"></div></template>
<style scoped>.plot{height:320px;width:100%;min-width:0}</style>
