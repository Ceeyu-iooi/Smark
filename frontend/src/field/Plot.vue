<script setup>
import {onMounted,onBeforeUnmount,ref,watch,inject} from 'vue'
import {chartEntryPhase} from '../chartEntryMotion.js'
import {init,use} from 'echarts/core'
import {LineChart,BarChart,HeatmapChart,BoxplotChart} from 'echarts/charts'
import {GridComponent,TooltipComponent,LegendComponent,VisualMapComponent,AriaComponent,DataZoomComponent} from 'echarts/components'
import {SVGRenderer} from 'echarts/renderers'
use([GridComponent,TooltipComponent,LegendComponent,VisualMapComponent,AriaComponent,DataZoomComponent,
  LineChart,BarChart,HeatmapChart,BoxplotChart,SVGRenderer])
const props=defineProps({option:Object})
const target=ref(null)
const entryMotion=inject('statisticsEntryMotion',false)
let chart,resize,theme,visibility,media,focusedPanel
let entered=false,intersecting=false,playing=false
const reduced=()=>document.documentElement.dataset.motion==='reduced' || media?.matches
function canPaint(){
  if(!target.value)return 'wait'
  return chartEntryPhase({
    enabled:entryMotion,entered,intersecting,
    reduced:reduced(),pageVisible:!document.hidden,
    measurable:target.value.clientWidth>0 && target.value.clientHeight>0,
  })
}
function paintOnFocus(){
  if(entryMotion && (!entered || playing) && target.value?.clientWidth && target.value?.clientHeight)paint(true)
}
function syncMotion(){
  if(!entryMotion)return
  if(!entered || (reduced() && playing))paint()
  else if(reduced())chart?.setOption({animation:false,animationDurationUpdate:0})
}
function syncPage(){
  if(!entryMotion)return
  if(document.hidden && playing)paint(true)
  else if(!document.hidden && !entered)paint()
}
function initialize(){
  if(chart)return
  chart=init(target.value,null,{renderer:'svg'})
  chart.on('finished',()=>{playing=false})
}
function paint(forceStatic=false){
  const phase=canPaint()
  if(phase==='wait' && !(forceStatic && target.value?.clientWidth && target.value?.clientHeight))return
  initialize()
  if(entryMotion){
    playing=phase==='animate' && !forceStatic
    entered=true
    visibility?.disconnect()
  }
  const css=getComputedStyle(target.value)
  const color=css.color
  const muted=css.getPropertyValue('--color-border').trim()
  const axis={axisLabel:{color},splitLine:{lineStyle:{color:muted}},axisLine:{show:false},axisTick:{show:false}}
  const {xAxis,yAxis,legend,...rest}=props.option
  const mergeAxis = item => ({
    ...axis,
    ...item,
    axisLabel: { ...axis.axisLabel, ...(item?.axisLabel || {}) },
    splitLine: item?.splitLine === false
      ? { show: false }
      : {
          ...axis.splitLine,
          ...(item?.splitLine || {}),
          lineStyle: { ...axis.splitLine.lineStyle, ...(item?.splitLine?.lineStyle || {}) },
        },
  })
  // Keep empty axis lists for pie and Sankey series.
  const styled = value => Array.isArray(value) ? value.map(mergeAxis) : value ? mergeAxis(value) : value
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
    xAxis:styled(xAxis),yAxis:styled(yAxis),...rest,
    ...(entryMotion?{
      animation:playing,
      animationDuration:680,animationDelay:0,
      animationEasing:'cubicOut',animationDurationUpdate:0,
    }:{})
  },true)
}
watch(()=>props.option,()=>paint(),{flush:"post"})
onMounted(()=>{
  media=matchMedia('(prefers-reduced-motion: reduce)')
  if(entryMotion){
    if('IntersectionObserver' in window){
      visibility=new IntersectionObserver(([record])=>{
        intersecting=record.isIntersecting
        if(intersecting)paint()
      },{threshold:.05})
      visibility.observe(target.value)
    }else intersecting=true
    focusedPanel=target.value.closest('.chart-panel') || target.value
    focusedPanel.addEventListener('focusin',paintOnFocus)
    media.addEventListener('change',syncMotion)
    document.addEventListener('visibilitychange',syncPage)
  }
  if('ResizeObserver' in window){
    resize=new ResizeObserver(()=>{
      if(!chart){paint();return}
      if(target.value.clientWidth && target.value.clientHeight &&
        (chart.getWidth()!==target.value.clientWidth || chart.getHeight()!==target.value.clientHeight)){
        chart.resize({animation:{duration:0}})
      }
    })
    resize.observe(target.value)
  }
  theme=new MutationObserver(records=>{
    if(records.some(record=>record.attributeName!=='data-motion'))paint()
    else syncMotion()
  })
  theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-material','data-motion']})
  paint()
})
onBeforeUnmount(()=>{
  resize?.disconnect();theme?.disconnect();visibility?.disconnect()
  focusedPanel?.removeEventListener('focusin',paintOnFocus)
  media?.removeEventListener('change',syncMotion)
  document.removeEventListener('visibilitychange',syncPage)
  chart?.dispose();chart=null
})
</script>
<template><div class="plot" ref="target"></div></template>
<style scoped>.plot{height:320px;width:100%;min-width:0}</style>
