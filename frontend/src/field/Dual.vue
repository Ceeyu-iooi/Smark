<script setup>
import {computed,ref} from 'vue'
import Plot from './Plot.vue'
import report from './currency.json'
import samples from './local-splits.json'
import rounds from './probes.json'
import {taskNames} from '../api.js'

const corpus=ref('csv'),metric=ref('ok')
const curve={
  xAxis:{type:'category',data:report.history.map(r=>r.epoch)},
  yAxis:{type:'value',min:0},
  series:report.sources.map((s,i)=>({type:'line',name:s.name.toUpperCase(),data:report.history.map(r=>r.validation[i].loss)}))
}
const groups=computed(()=>rounds.flatMap((run,index)=>run.groups.filter(g=>g.source===corpus.value)
  .map(g=>({...g,title:(g.mode==='local'?'本地':'百炼')+(index?' · 调整后':' · 调整前')}))).sort((a,b)=>a.mode.localeCompare(b.mode)))
const comparison=computed(()=>({
  grid:{left:84,right:18,bottom:64,top:16},
  color:['#86cdc4','#14766b','#a8c6ff','#325ac9'],
  yAxis:{type:'category',inverse:true,data:Object.values(taskNames)},
  xAxis:{type:'value',minInterval:1,max:metric.value==='ok'?6:undefined},
  series:groups.value.map(g=>({type:'bar',name:g.title,data:g[metric.value]}))
}))
const layerMetric=ref('nonempty')
const splits=['训练','验证','测试']
const matrix=computed(()=>{
  const counts=samples.flatMap((g,x)=>g.layers.map((l,y)=>[x,y,l[layerMetric.value]]))
  const max=layerMetric.value==='items'?Math.max(1,...counts.map(a=>a[2])):40
  return {
    grid:{left:78,top:10,bottom:48,right:12},
    tooltip:{trigger:'item',confine:true,renderMode:'richText',formatter:({data:[x,y,v]})=>
      samples[x].source.toUpperCase()+' · '+splits[x%3]+' · '+Object.values(taskNames)[y]+'  '+v},
    xAxis:{type:'category',data:samples.map(g=>g.source.toUpperCase()+'\n'+splits[g.split]),axisLabel:{interval:0,fontSize:11}},
    yAxis:{type:'category',inverse:true,data:Object.values(taskNames)},
    visualMap:{show:false,min:0,max,inRange:{color:['#ecf4ff','#97c8ea','#20548a']}},
    series:[{type:'heatmap',data:counts,label:{show:true,fontSize:11},itemStyle:{borderWidth:2,borderColor:'transparent',borderRadius:5}}]
  }
})
function percent(n,d){return d?(100*n/d).toFixed(1)+'%':'—'}
</script>
<template>
<div class="duo">
  <section>
    <h2>金额上下文 · 120 轮训练</h2>
    <p>用数字前文和数字形态预测后面是否出现「元」。曲线为验证集交叉熵，越低越好。</p>
    <Plot :option="curve"/>
    <article v-for="{name,sizes,test} in report.sources" :key="name">
      <b>{{name.toUpperCase()}}</b> · 训练 / 验证 / 测试 {{sizes.map(v=>v.toLocaleString()).join(' / ')}} 篇
      <div>弱标签精确率 {{percent(test.tp,test.tp+test.fp)}}　召回率 {{percent(test.tp,test.tp+test.fn)}}　F1 {{percent(2*test.tp,2*test.tp+test.fp+test.fn)}}</div>
    </article>
    <p>统计单位为数字候选。右侧单位只用于生成弱标签，结果不代表完整实体的人工准确率。</p>
  </section>
  <section>
    <header><h2>逐层对照</h2><select v-model="corpus" aria-label="评测语料"><option value="csv">CSV</option><option value="json">JSON</option></select>
      <select v-model="metric" aria-label="对照指标"><option value="ok">通过校验的片段数</option><option value="count">返回条目数</option></select></header>
    <p>每份语料选取 6 条脱敏金额短句，训练、验证、测试各 2 条。比较同一批短句在规则调整前后的输出。</p>
    <Plot :option="comparison"/>
    <article v-for="g in groups" :key="g.title">{{g.title}}　目标金额覆盖 <b>{{g.hits}} / {{g.expected}}</b></article>
    <p>百炼使用 DeepSeek V4.1 Flash。校验检查格式、位置与依赖，未通过或未返回的层不计入条目。小样本受模型随机性影响。</p>
  </section>
</div>
<section class="split-summary">
  <header><h2>本地 NLP · 240 篇完整文本</h2>
    <select v-model="layerMetric" aria-label="本地标注指标"><option value="nonempty">非空篇数</option><option value="ok">通过校验篇数</option><option value="items">标注条目数</option></select>
  </header>
  <p>每组按文件顺序取前 40 篇不超过一万码点的去重文本。校验通过可以是空结果，证据不足时模型可能不返回该层。</p>
  <Plot :option="matrix"/>
</section>
</template>
<style scoped>
.split-summary{margin-top:20px;overflow-x:auto}
.split-summary :deep(.plot){min-width:370px;height:400px}
article{padding:10px 0;border-top:1px solid var(--line);font-size:13px;font-variant-numeric:tabular-nums}
header{flex-wrap:wrap;gap:8px}
</style>
