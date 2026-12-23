<script setup>
import {ref,computed} from 'vue'
import Dual from './Dual.vue'
import Plot from './Plot.vue'
import training from './boundaries.json'
import runs from './comparison.json'
import corpus from './coverage.json'
import './field.css'
const selected=ref(runs.length-1), model=ref('person'),metric=ref('F1'),signal=ref('loss')
const route=['本地 NLP','混合','DeepSeek']
const names={person:'人名区间',identity:'诉讼身份',decision:'裁判事件'}
const labels=['分词','关键词','词性','实体','分段','关系','事件','情感','意图','语义','纠错']
const run=computed(()=>runs[selected.value])
function score({hit,extra,miss},key){
  const [a,b]=key==='精确率'?[hit,hit+extra]:key==='召回率'?[hit,hit+miss]:[2*hit,2*hit+extra+miss]
  return b?+(100*a/b).toFixed(2):null
}
const category=data=>({type:'category',data})
const percent={type:'value',min:0,max:100,axisLabel:{formatter:'{value}%'}}
const line=computed(()=>({
  xAxis:{type:'value',min:0,max:320},yAxis:signal.value==='loss'?{type:'value'}:percent,
  dataZoom:[{type:'inside',zoomOnMouseWheel:'ctrl'},{height:12,bottom:32,showDetail:false}],
  grid:{left:56,right:20,bottom:76,top:20},
  series:['train','dev'].map((key,i)=>({type:'line',name:['训练集','验证集'][i],showSymbol:false,
    lineStyle:{width:2,type:i?'dashed':'solid'},
    data:training.curve.map(p=>[p.step,signal.value==='loss'?p[key].loss:score(p[key],'F1')])}))
}))
const trends=computed(()=>({
  xAxis:category(runs.map(r=>r.version)),yAxis:percent,
  series:route.map((name,i)=>({type:'bar',name,barMaxWidth:24,data:runs.map(r=>score(r.routes[i].scores[model.value],metric.value))}))
}))
const mistakes=computed(()=>({
  xAxis:{type:'value',minInterval:1},yAxis:category(route),
  series:['hit','extra','miss'].map((key,i)=>({type:'bar',stack:'errors',barWidth:22,name:['命中','误标','漏标'][i],
    data:run.value.routes.map(m=>m.scores[model.value][key])})),
  grid:{left:88,right:24,top:12,bottom:64}
}))
const heat=computed(()=>({
  grid:{top:12,bottom:40,left:64,right:12},xAxis:category(route),yAxis:{...category(labels),inverse:true},
  tooltip:{trigger:'item',confine:true,renderMode:'richText',formatter:p=>route[p.value[0]]+' · '+labels[p.value[1]]+'  '+p.value[2]+' / '+run.value.n},
  visualMap:{show:false,min:0,max:run.value.n,inRange:{color:['#ecf4f4','#71b8b2','#075e68']}},
  series:[{type:'heatmap',label:{show:true,formatter:p=>p.value[2]},itemStyle:{borderWidth:2,borderColor:'transparent'},
    data:run.value.routes.flatMap((m,i)=>m.layers.map((l,j)=>({value:[i,j,l.ok],label:{color:l.ok>5?'#fff':'#162942'}})))}]
}))
const timing=computed(()=>({
  xAxis:category(route),yAxis:{type:'value'},tooltip:{trigger:'item',renderMode:'richText',formatter:p=>p.value.join(' · ')+' ms'},
  series:[{type:'boxplot',data:run.value.routes.map(r=>{
    const t=[...r.ms].sort((a,b)=>a-b)
    return [t[0],(t[1]+t[2])/2,(t[3]+t[4])/2,(t[5]+t[6])/2,t[7]]
  })}]
}))
const output={xAxis:{type:'value',max:corpus.documents},yAxis:{...category(labels),inverse:true},
  grid:{left:64,right:22,bottom:64,top:8},
  series:['nonempty','empty','unfinished'].map((key,i)=>({type:'bar',name:['有条目','空结果','未完成'][i],stack:'all',
    data:corpus.layers.map(l=>[l.nonempty,l.ok-l.nonempty,corpus.documents-l.ok][i])}))}
</script>
<template>
<div class="field-studio">
  <header><div><h1>标注评测</h1><p>金额与姓名边界训练 · 分组抽样 · 逐层对照</p></div>
    <a href="#routes">比较三种模式 ↓</a></header>
  <Dual/>
  <div class="duo">
    <section><header><h2>姓名边界学习曲线</h2><select aria-label="训练指标" v-model="signal"><option value="loss">交叉熵损失</option><option value="score">弱标签 F1</option></select></header>
      <p>横轴为训练轮次，拖动下方滑块查看局部变化</p><Plot :option="line"/></section>
    <section><h2>留出集 · 弱标签</h2>
      <p>第 {{training.step}} 轮 · {{training.test.n.toLocaleString()}} 个候选区间</p>
      <strong class="big">{{score(training.test,'F1')}}%</strong> F1
      <dl><div v-for="(k,i) in ['hit','extra','miss']" :key="k"><dt>{{['命中','误标','漏标'][i]}}</dt><dd>{{training.test[k]}}</dd></div></dl>
      <p>按称谓和脱敏格式自动生成参考标签。分数衡量与这些规则的一致程度，尚无人工作答。</p>
      <p>训练 / 验证 / 测试文书　{{training.sizes.join(' / ')}}</p>
    </section>
  </div>
  <header id="routes"><div><h2>三种模式，四轮对照</h2><p>固定 8 篇原创短文 · {{run.model}} · 每版运行一次</p></div>
    <select aria-label="对照版本" v-model="selected"><option v-for="(r,i) in runs" :key="r.version" :value="i">第 {{i+1}} 轮 · {{r.version}}</option></select></header>
  <div class="duo">
    <section><header><h2>各轮得分</h2><select aria-label="测量对象" v-model="model"><option v-for="(name,k) in names" :key="k" :value="k">{{name}}</option></select>
      <select v-model="metric" aria-label="质量指标"><option>F1</option><option>精确率</option><option>召回率</option></select></header>
      <p>人名 15 处、身份关系 10 条、裁判事件 2 项。空分母不绘制。</p><Plot :option="trends"/></section>
    <section><h2>{{names[model]}} · 第 {{selected+1}} 轮</h2><p>同一处预测只计一次命中</p><Plot :option="mistakes"/></section>
    <section><h2>图层完成数 · 第 {{selected+1}} 轮</h2><p>每格最多 8 篇，完成可包含空结果</p><Plot :option="heat"/></section>
    <section><h2>处理耗时 · 毫秒</h2><p>范围为最小至最大值，含远程等待，未计 HanLP 预处理</p><Plot :option="timing"/></section>
    <section><h2>本地 NLP · 各层产出</h2><p>{{corpus.documents}} 篇验证文书，按文书计数</p><Plot :option="output"/></section>
    <section><h2>验证集条目</h2><dl><div v-for="(l,i) in corpus.layers" :key="l.key"><dt>{{labels[i]}}</dt><dd>{{l.items.toLocaleString()}}</dd></div></dl></section>
  </div>
  <details><summary>评分范围与训练方法</summary><p>第 1 轮为基线，第 2 轮接入跨行姓名分类器并区分申请与裁判，第 3 轮明确支付方向，第 4 轮补充匿名编号检查。人名匹配词面和起点，身份匹配有向端点，裁判事件匹配标签和整句。短文参与提示调整，分数只适用于回归检查。其他图层只统计完成情况。</p></details>
</div>
</template>
