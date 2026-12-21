<script setup>
import ResearchRounds from './ResearchRounds.vue';
import {computed, onMounted, onUnmounted, ref} from "vue";
import {
  cellReason, cellValue, countText, hasReport, isTraining, latencyText, layerLabels,
  metricLabels, matrixMetrics, modeIds, modeLabels, rateText, trendSegments, validRate, changeText, signedChange, trainingFigureSummary,
} from "../researchPresentation.js";

const catalog = [
  {id:"audit", label:"原创审计样例", file:"annotation-benchmark.json"},
  {id:"corpus", label:"语料留样", file:"annotation-benchmark-corpus.json"},
];
const active=ref("audit"), report=ref(null), status=ref("loading"), metric=ref("f1"), focus=ref("ner");
const training=ref(null), trainMessage=ref(""), curve=ref("precisionAt5");
const measureKeys=Object.keys(metricLabels), layerKeys=Object.keys(layerLabels);
const curveLabels={precisionAt5:"前 5 词复现率", mrrAt10:"前 10 词的首个复现排名倒数"};
const selectedMode=ref("local");
const lineSegments=computed(()=>trendSegments(training.value?.epochs,curve.value));
const isRatio=computed(()=>curve.value==="mrrAt10");
const curveText=(v,key=curve.value)=>!validRate(v)?"—":key==="mrrAt10"?v.toFixed(3):rateText(v);
const goldExists=computed(()=>modeIds.some(id=>layerKeys.some(key=>report.value?.modes?.[id]?.layers?.[key]?.goldDocuments>0)));
const selMode=computed(()=>report.value?.modes?.[selectedMode.value]);
const selLayer=computed(()=>selMode.value?.layers?.[focus.value]);
const latencyModes=computed(()=>modeIds.flatMap(id=>{
  const m=report.value?.modes[id],a=m?.latencyMs?.p50,b=m?.latencyMs?.p95;
  return m?.measurement==="measured"&&Number.isFinite(a)&&Number.isFinite(b)&&a>=0&&b>=a ? [{id,a,b}] : [];
}));
const latencyCeiling=computed(()=>{
  const max=Math.max(1,...latencyModes.value.map(r=>r.b));
  return Math.max(10,10**Math.ceil(Math.log10(max)));
});
const latencyPos=(ms)=>100*Math.log1p(ms)/Math.log1p(latencyCeiling.value);
const latencyTicks=computed(()=>Array.from({length:Math.min(12,1+Math.log10(latencyCeiling.value))},(_,i)=>10**i));
const localReports=ref({});
let currentRequest, trainingRequest, activeLoad=0;
async function select(id) {
  currentRequest?.abort(); const version=++activeLoad;
  active.value=id; report.value=null; status.value="loading";
  if (localReports.value[id]) { report.value=localReports.value[id]; metric.value=goldExists.value?"f1":"completion"; status.value="ready"; return; }
  currentRequest=new AbortController();
  try {
    const response=await fetch("/research/"+catalog.find(e=>e.id===id).file,{signal:currentRequest.signal,cache:"no-cache"});
    if (!response.ok) throw Error();
    const json=await response.json();
    if (!hasReport(json)) throw Error();
    if (version===activeLoad) { report.value=json; metric.value=goldExists.value?"f1":"completion"; status.value="ready"; }
  } catch { if (version===activeLoad) status.value="unavailable"; }
}
async function readLocal(event) {
  const file=event.target.files[0]; event.target.value="";
  if (!file) return;
  try {
    if (file.size>2*1024*1024) throw Error();
    const data=JSON.parse(await file.text());
    if (isTraining(data)) {
      const clean=trainingFigureSummary(data);
      trainingRequest?.abort(); training.value=clean; trainMessage.value="已在本机载入训练汇总。"; return;
    }
    if (!hasReport(data)) throw Error();
    localReports.value={...localReports.value,imported:data};
    await select("imported"); trainMessage.value="已在本机载入评估汇总。";
  } catch { trainMessage.value="文件不符合汇总报告格式，或超过 2 MB。原报告未更改。"; }
}
onMounted(async()=>{
  select("audit");
  trainingRequest=new AbortController();
  try {
    const response=await fetch("/research/keyword-training.json",{signal:trainingRequest.signal,cache:"no-cache"});
    if (!response.ok) return;
    const data=await response.json(); if (!training.value && isTraining(data)) training.value=data;
  } catch { /* A self-supervised report is optional. Never synthesize a missing run. */ }
});
onUnmounted(()=>{activeLoad++;currentRequest?.abort(); trainingRequest?.abort();});
function chooseCell(id,key){ selectedMode.value=id; focus.value=key; }
function heatStyle(value) {
  return validRate(value) ? {"--score-tone":(12+Math.round(56*value))+"%"} : {};
}
function metricPoint(id,key) { return cellValue(report.value?.modes?.[id],focus.value,key); }
function prettyDate(v){ if(!v) return "—"; const d=new Date(v);return Number.isNaN(+d)?"—":d.toLocaleString("zh-CN",{hour12:false}); }
const sourceLabel={measured:"实测", "not-run":"未实测", local:"本地实测",live:"在线实测",replay:"固定回放",offline:"离线实测",
  "synthetic-labelled":"原创合成标注样例","fixed-synthetic-probes":"固定审计样例","unlabelled-local":"本地无金标文本","dev":"开发集","test":"留出测试集"};
const pretty=(x)=>typeof x==="string" && x.length ? (sourceLabel[x]||x) : "—";
</script>
<template>
  <section class="annotation-research" aria-labelledby="research-title">
    <header class="ar-heading"><div><span class="ar-brow">SMARK / 研究记录</span><h1 id="research-title">标注实验</h1><p>对照三种标注模式，区分模型质量、任务完成率与代理训练目标。</p></div>
      <label class="ar-upload">载入本机报告<input type="file" accept=".json,application/json" @change="readLocal"></label>
    </header>
    <p v-if="trainMessage" role="status" class="ar-message">{{trainMessage}}</p>
    <div class="ar-controls"><div role="group" aria-label="评估语料" class="ar-switch">
      <button v-for="s in catalog" :key="s.id" :aria-pressed="active===s.id" @click="select(s.id)">{{s.label}}</button>
      <button v-if="localReports.imported" :aria-pressed="active==='imported'" @click="select('imported')">本机报告</button>
    </div></div>
    <div v-if="status!=='ready'" class="ar-panel ar-placeholder" role="status"><b>{{status==='loading'?'读取评估报告…':'暂无可读取的评估报告'}}</b>
      <p v-if="status!=='loading'">不以示例值填补实测结果。</p><button v-if="status!=='loading'" @click="select(active)">重新读取</button>
    </div>
    <template v-if="report">
      <div class="ar-meta"><div><small>语料</small><strong>{{report.corpusName}}</strong></div><div><small>划分</small><strong>{{pretty(report.split)}}</strong></div><div><small>证据类型</small><strong>{{pretty(report.evidenceKind)}}</strong></div><div><small>生成时间</small><strong>{{prettyDate(report.generatedAt)}}</strong></div></div>
      <section class="ar-panel">
        <header class="ar-panelhead"><div><span class="ar-index">01 / 模式对照</span><h2>任务执行概况</h2></div><span class="ar-note">处理完成 ≠ 标注正确</span></header>
        <div class="ar-modegrid"><article v-for="id in modeIds" :key="id" class="ar-mode">
          <div class="ar-modeline"><i :class="'ar-key ar-key-'+id" aria-hidden="true"/><h3>{{modeLabels[id]}}</h3></div>
          <template v-if="report.modes[id].measurement==='measured'"><div class="ar-stat">{{countText(report.modes[id].successLayers)}}<small> / {{countText(report.modes[id].requestedLayers)}} 层次请求</small></div>
          <dl><div><dt>文书数</dt><dd>{{countText(report.modes[id].documents)}}</dd></div><div><dt>耗时 P50 / P95</dt><dd>{{latencyText(report.modes[id].latencyMs?.p50)}} / {{latencyText(report.modes[id].latencyMs?.p95)}}</dd></div>
          <div><dt>来源</dt><dd>{{pretty(report.modes[id].source)}}</dd></div></dl></template>
          <template v-else><div class="ar-unmeasured">未实测</div><p class="ar-note">无可比较的数值。</p></template>
        </article></div>
        <figure v-if="latencyModes.length" class="ar-latency"><figcaption>单篇处理耗时 <small>实心点 P50 · 空心点 P95 · 对数刻度</small></figcaption>
          <div v-for="row in latencyModes" :key="row.id" class="ar-lat-row"><span>{{modeLabels[row.id]}}</span><div class="ar-lat-axis" :aria-label="'中位数 '+latencyText(row.a)+'，第95百分位 '+latencyText(row.b)">
            <i class="ar-lat-span" :style="{left:latencyPos(row.a)+'%',width:(latencyPos(row.b)-latencyPos(row.a))+'%'}"/><i class="ar-lat-dot filled" :style="{left:latencyPos(row.a)+'%'}"/><i class="ar-lat-dot" :style="{left:latencyPos(row.b)+'%'}"/></div></div>
          <div class="ar-lat-row ar-lat-ticks" aria-hidden="true"><span>毫秒</span><div><small v-for="t in latencyTicks" :key="t" :style="{left:latencyPos(t)+'%'}">{{t>=1000?t/1000+'k':t}}</small></div></div>
        </figure>
      </section>
      <section class="ar-panel">
        <header class="ar-panelhead"><div><span class="ar-index">02 / 标注层</span><h2>逐层指标矩阵</h2></div>
          <div role="group" aria-label="矩阵指标" class="ar-switch"><button v-for="(label,k) in matrixMetrics" :key="k" :aria-pressed="metric===k" @click="metric=k">{{label}}</button></div></header>
        <p class="ar-note">{{goldExists?'分数按该层已标注的文书计算。选择单元格可核对命中、误报与漏报。':'本语料没有可用金标；仅展示运行与产出，不估算正确率。'}}</p>
        <div class="ar-figures">
          <table class="ar-matrix"><caption class="visually-hidden">三模式各标注层{{matrixMetrics[metric]}}，单位百分比</caption><thead><tr><th scope="col">标注层</th><th v-for="id in modeIds" :key="id" scope="col">{{modeLabels[id]}}</th></tr></thead>
            <tbody><tr v-for="key in layerKeys" :key="key"><th scope="row">{{layerLabels[key]}}</th><td v-for="id in modeIds" :key="id">
              <button :class="{scored:cellValue(report.modes[id],key,metric)!==null}" :style="heatStyle(cellValue(report.modes[id],key,metric))" :aria-pressed="selectedMode===id&&focus===key" :aria-label="modeLabels[id]+' '+layerLabels[key]+' '+matrixMetrics[metric]+' '+cellReason(report.modes[id],key,metric)" @click="chooseCell(id,key)">{{cellReason(report.modes[id],key,metric)}}</button>
            </td></tr></tbody></table>
          <aside class="ar-detail"><span class="ar-brow">单层证据</span><h3>{{layerLabels[focus]}}</h3>
            <p>{{modeLabels[selectedMode]}}</p>
            <template v-if="selMode?.measurement==='measured' && selLayer">
              <div v-for="k in measureKeys" :key="k" class="ar-trackrow"><span>{{metricLabels[k]}}</span><span class="ar-track"><i v-if="metricPoint(selectedMode,k)!==null" :style="{width:100*metricPoint(selectedMode,k)+'%'}"/></span><b>{{rateText(metricPoint(selectedMode,k))}}</b></div>
              <dl><div v-for="[k,label] in [['goldDocuments','有金标文书'],['requested','请求'],['succeeded','成功'],['failed','失败'],['abstained','弃答'],['localFallback','本地回退'],['items','产出条目']]" :key="k"><dt>{{label}}</dt><dd>{{countText(selLayer[k])}}</dd></div></dl>
              <p class="ar-note" v-if="selLayer.micro && selLayer.goldDocuments>0">命中 {{countText(selLayer.micro.tp)}} · 误报 {{countText(selLayer.micro.fp)}} · 漏报 {{countText(selLayer.micro.fn)}}</p>
            </template><p v-else class="ar-note">{{selMode?.measurement==='measured'?'未请求该层。':'该模式尚无实测记录。'}}</p>
          </aside>
        </div>
      </section>
      <details class="ar-panel ar-provenance"><summary>实验口径与溯源</summary><dl><div v-if="report.datasetFingerprint"><dt>数据指纹</dt><dd>{{report.datasetFingerprint}}</dd></div><div><dt>引擎版本</dt><dd>{{pretty(report.engineVersion)}}</dd></div>
        <div v-for="id in modeIds" :key="id"><dt>{{modeLabels[id]}}</dt><dd>{{pretty(report.modes[id].modelVersion)}} · 网络调用 {{countText(report.modes[id].networkCalls)}}<template v-if="report.modes[id].tokenUsage?.reportedCalls>0"> · 已报告输入 / 输出 token：{{countText(report.modes[id].tokenUsage.promptTokens)}} / {{countText(report.modes[id].tokenUsage.completionTokens)}}（{{countText(report.modes[id].tokenUsage.reportedCalls)}} 次调用）</template></dd></div></dl>
        <p>精确率 = 命中 /（命中 + 误报）；召回率 = 命中 /（命中 + 漏报）；F1 为二者的调和平均。无金标、未请求、未实测与实测零分分别呈现。</p></details>
    </template>
    <ResearchRounds v-if="active==='audit'" />
    <section class="ar-panel ar-training">
      <header class="ar-panelhead"><div><span class="ar-index">03 / 训练迭代</span><h2>关键词候选重排</h2></div><span class="ar-tag">自监督代理任务</span></header>
      <p class="ar-note">观察前 512 个码点中前半段提取的候选词能否在后文复现，不等同于人工关键词标注准确率。</p>
      <template v-if="training">
        <div class="ar-splits"><span v-for="[id,label] in [['train','训练'],['dev','验证'],['test','测试']]" :key="id">{{label}} <b>{{countText(training.splits?.[id])}}</b> 篇</span><span v-if="training.quarantinedDocuments!=null">跨集近重复隔离 <b>{{countText(training.quarantinedDocuments)}}</b> 篇</span></div>
        <div class="ar-tools"><label>观察指标 <select v-model="curve"><option v-for="(label,id) in curveLabels" :key="id" :value="id">{{label}}</option></select></label><span>{{training.epochs.length}} 个验证检查点 · 选定第 {{training.selectedEpoch}} 轮</span></div>
        <figure class="ar-curve"><figcaption>验证集 · {{curveLabels[curve]}}<span v-if="validRate(training.devBaseline?.[curve])" class="ar-reference">虚线：排序基线 {{curveText(training.devBaseline[curve])}}</span></figcaption>
          <svg viewBox="0 0 690 200" role="img" :aria-label="'验证集各轮'+curveLabels[curve]+'，数值也可在下方明细中读取'"><g transform="translate(46 14)">
            <g v-for="tick in [0,.25,.5,.75,1]" :key="tick"><line x1="0" x2="620" :y1="148*(1-tick)" :y2="148*(1-tick)" class="ar-gridline"/><text x="-6" :y="148*(1-tick)+4" text-anchor="end">{{isRatio?tick:100*tick+'%'}}</text></g>
            <line v-if="validRate(training.devBaseline?.[curve])" x1="0" x2="620" :y1="148*(1-training.devBaseline[curve])" :y2="148*(1-training.devBaseline[curve])" class="ar-baseline"/>
            <g v-for="(part,index) in lineSegments" :key="index"><polyline :points="part.map(p=>p.x+','+p.y).join(' ')" class="ar-series"/><circle v-for="p in part" :key="p.epoch" :cx="p.x" :cy="p.y" :r="p.epoch===training.selectedEpoch?5:2.5" class="ar-dot"><title>第 {{p.epoch}} 轮 · {{curveText(p.value)}}</title></circle></g>
            <text x="0" y="172">第 {{training.epochs[0].epoch}} 轮</text><text v-if="training.epochs.length>1" x="620" y="172" text-anchor="end">第 {{training.epochs.at(-1).epoch}} 轮</text>
          </g></svg>
        </figure>
        <div class="ar-test"><strong>留出测试集</strong><span>基线 {{curveText(training.test.baseline[curve])}}</span><span>选定模型 {{curveText(training.test.trained[curve])}}</span>
          <span>样本 {{countText(training.test.trained.documents)}} · 可评 {{countText(training.test.trained.eligibleDocuments)}}</span></div>
        <p class="ar-ci">相较基线 {{changeText(training.test.baseline[curve],training.test.trained[curve],isRatio)}}<template v-if="training.paired95?.[curve]?.length===2">；配对 95% 区间 {{signedChange(training.paired95[curve][0],isRatio)}} 至 {{signedChange(training.paired95[curve][1],isRatio)}}</template>。</p>
        <details><summary>逐轮数据</summary><table class="ar-runs"><thead><tr><th>轮次</th><th>可评文书</th><th>前 5 词复现率</th><th>前 10 词 MRR</th></tr></thead><tbody><tr v-for="e in training.epochs" :key="e.epoch"><td>{{e.epoch}}</td><td>{{countText(e.dev.eligibleDocuments)}}</td><td>{{rateText(e.dev.precisionAt5)}}</td><td>{{curveText(e.dev.mrrAt10,'mrrAt10')}}</td></tr></tbody></table></details>
      </template>
      <div v-else class="ar-no-training">未载入训练报告。可通过上方「载入本机报告」查看本地汇总文件，文件不会上传。</div>
    </section>
  </section>
</template>
<style scoped src="../styles/annotation-research.css"></style>
