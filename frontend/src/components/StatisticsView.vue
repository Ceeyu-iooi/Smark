<script setup>
import KeywordPortrait from "./KeywordPortrait.vue";
import EntityStack from "./EntityStack.vue";
import Distribution from "./Distribution.vue"
import LingxiChart from "./charts/LingxiChart.vue";
import { annotationCoverage, entityWindows, entityRowsWithValues } from "../dashboardModel.js";
import { computed, provide, ref } from "vue";
import { entityNames, taskNames } from "../api.js";

import AnimatedNumber from "./AnimatedNumber.vue";


provide("statisticsEntryMotion", true);
const range = ref(50);
const props = defineProps({ statistics: Object });
const emit = defineEmits(["refresh"]);
const entityRows = computed(() =>
    Object.entries(props.statistics?.entityLabels || {}).sort(
      (a, b) => b[1] - a[1],
    ),
  ),
  posRows = computed(() =>
    Object.entries(props.statistics?.posLabels || {}).sort(
      (a, b) => b[1] - a[1],
    ),
  );
const entityGroups = computed(() => entityRows.value.map(([key, total]) => ({ model: entityNames[key] || key, total })));
const totalEntities = computed(() =>
  entityRows.value.reduce((sum, [, count]) => sum + count, 0),
);

const coverage = computed(() => annotationCoverage(props.statistics));
const progress = computed(() => coverage.value.ratio === null ? '—' :
  new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:1}).format(coverage.value.ratio));
const savedRows = computed(() => entityRowsWithValues(props.statistics?.recentEntities || []));
const windows = computed(() => entityWindows(savedRows.value.length));
const activeRange = computed(() => windows.value.includes(range.value) ? range.value : 0);
const displayedRows = computed(() => activeRange.value ? savedRows.value.slice(0, activeRange.value) : savedRows.value);
</script>
<template>
  <section class="page-heading">
    <div>
      <h1>标注统计</h1>
    </div>
    <button class="btn btn-outline-primary" @click="emit('refresh')">
      刷新统计
    </button>
  </section>
  <template v-if="statistics"
    ><section class="team-counts statistics-counts" aria-label="标注统计">
      <article class="annotation-metric">
        <div><span>已标注文本</span><strong><AnimatedNumber :value="coverage.annotated"/></strong></div>
        <div class="annotation-ring" role="img" :aria-label="'已标注 '+coverage.annotated+' / '+coverage.total+' 篇，标注率 '+progress" :title="'已标注 '+coverage.annotated+' / '+coverage.total+' 篇'">
          <svg viewBox="0 0 64 64" aria-hidden="true">
            <circle class="ring-track" cx="32" cy="32" r="26"/>
            <circle v-if="coverage.ratio>0" class="ring-value" cx="32" cy="32" r="26" pathLength="100" :stroke-dasharray="coverage.ratio*100+' 100'" :style="{'--coverage-progress':coverage.ratio*100+' 100'}"/>
          </svg>
          <b>{{progress}}</b>
        </div>
      </article>
      <article>待标注文本<strong><AnimatedNumber :value="coverage.pending"/></strong></article>
      <article>实体出现<strong><AnimatedNumber :value="totalEntities"/></strong></article>
      <article>标注条目<strong><AnimatedNumber :value="Object.values(statistics.itemCounts||{}).reduce((n,v)=>n+v,0)"/></strong></article>
    </section>
    <div v-if="!statistics.savedCount" class="empty-state surface">
      <h2>保存第一份标注，发现更多信息。</h2>
      <p class="muted">保存后的实体、词性和关键词将在这里展示。</p>
    </div>
    <div v-else class="statistics-grid">
      <article class="surface chart-panel entity-composition" v-reveal>
        <h2>实体构成</h2>

        <div v-if="!totalEntities" class="empty-state caption">
          当前保存结果中没有实体。
        </div>
        <div v-else class="entity-chart" data-chart-motion="static">
          <LingxiChart type="donut" :groups="entityGroups" title="实体构成" unit="处" legend-label="实体类别图例"/>
        </div>
      </article>
      <article class="surface chart-panel" v-reveal="1">
        <div class="panel-heading">
          <h2>逐篇实体构成</h2>
          <nav v-if="windows.length>1" class="entity-window" aria-label="逐篇实体统计范围">
            <button v-for="n in windows" :key="n" type="button" :aria-pressed="activeRange===n" @click="range=n">{{n ? n+' 篇' : '全部 '+savedRows.length+' 篇'}}</button>
          </nav>
        </div>
        <EntityStack :rows="displayedRows" :total="savedRows.length"/>
      </article>
      <article class="surface chart-panel" v-reveal="2">
        <h2>词性分布</h2>

        <p v-if="!posRows.length" class="muted caption">暂无保存的词性结果。</p>
        <div v-if="posRows.length"><Distribution flow :rows="posRows"/></div>
      </article>
      <article class="surface chart-panel" v-reveal="3">
        <h2>关键词云</h2>
        <KeywordPortrait :words="statistics.keywords"/>
      </article>
    </div>
    <details class="statistics-layer-details">
      <summary>各层明细 <span>{{ Object.keys(taskNames).length }} 层</span></summary>
      <div class="metric-grid secondary-metrics">
        <article class="metric-card">
          <p class="muted">文本总数</p>
          <strong><AnimatedNumber :value="statistics.documentCount" /></strong
          ><span>{{ statistics.savedCount }} 份已保存标注</span>
        </article>
        <article
          v-for="(name, task) in taskNames"
          v-reveal
          :key="task"
          class="metric-card"
        >
          <p class="muted">{{ name }}条目</p>
          <strong
            ><AnimatedNumber
              :value="statistics.itemCounts[task] || 0" /></strong
          ><span>覆盖 {{ (statistics.coverage[task] || 0) }} 份文本</span>
        </article>
      </div>
    </details></template
  >
</template>

<style scoped>
.entity-window{display:flex;flex-wrap:wrap;gap:2px;padding:3px;background:var(--bg-muted);border-radius:12px}
.entity-window button{border:0;background:transparent;border-radius:9px;padding:5px 10px;min-height:30px;font-size:.8rem;color:var(--text-2)}
.entity-window button[aria-pressed=true]{background:var(--raised);color:var(--text);box-shadow:0 1px 5px #1620421e}
.statistics-grid .panel-heading{align-items:center;flex-wrap:wrap}
.statistics-counts .annotation-metric {
  --completion-color: #238e65;
  display:flex; align-items:center; justify-content:space-between; gap:8px;
}
.annotation-metric > div:first-child { min-width:0; }
.statistics-counts .annotation-metric strong { color:var(--completion-color); }
.annotation-ring {
  width:clamp(42px,6cqi,70px); flex:none; aspect-ratio:1;
  display:grid; place-items:center; font-variant-numeric:tabular-nums;
}
.annotation-ring svg,.annotation-ring b { grid-area:1/1; }
.annotation-ring svg { width:100%; fill:none; stroke-width:5; transform:rotate(-90deg); }
.annotation-ring b { color:var(--completion-color); font-size:clamp(9px,1.1cqi,13px); font-weight:650; letter-spacing:-.025em; }
.ring-track { stroke:color-mix(in srgb,var(--completion-color) 18%,var(--raised)); }
.ring-value { stroke:var(--completion-color); stroke-linecap:round; }
:root[data-theme=dark] .annotation-metric { --completion-color:#51c89a; }
.entity-composition { container-type:inline-size; display:flex; flex-direction:column; align-self:stretch; }
.entity-chart { display:grid; align-content:center; flex:1; min-height:320px; }
.entity-chart :deep(.usage-pie-layout) { grid-template-columns:minmax(0,.85fr) minmax(9.25rem,1fr); gap:clamp(12px,3cqi,28px); }
.entity-chart :deep(.usage-donut) { max-width:256px; }
.entity-chart :deep(.usage-legend) { max-block-size:260px; overflow-y:auto; scrollbar-width:thin; scrollbar-gutter:stable; padding:2px; gap:4px; align-content:start; }
.entity-chart :deep([data-pie-legend]) { min-block-size:32px; grid-template-columns:minmax(0,1fr) max-content max-content; gap:8px; }
.entity-chart :deep(.usage-model-provider:empty) { display:none; }
@container(max-width:345px) {
  .entity-chart :deep(.usage-pie-layout) { grid-template-columns:minmax(0,1fr); }
  .entity-chart :deep(.usage-donut) { max-width:156px; }
  .entity-chart :deep(.usage-legend) { max-block-size:190px; }
}
@media(max-width:833px) {
  .statistics-grid > article:nth-child(n) { order:0; }
}
@media(prefers-reduced-motion:no-preference) {
  html:not([data-motion=reduced]) .ring-value { animation:coverage-entry .68s cubic-bezier(.18,.78,.23,1) both; }
  /* Keep the animation alive after v-reveal removes its temporary classes. */
  html:not([data-motion=reduced]) .entity-composition:not(.reveal-pending:not(.reveal-visible)) :deep(.usage-donut svg) {
    animation:entity-chart-entry .78s cubic-bezier(.18,.78,.23,1) backwards;
    transform-origin:center;
  }
}
@keyframes coverage-entry { from { stroke-dasharray:0 100; } to { stroke-dasharray:var(--coverage-progress); } }
@keyframes entity-chart-entry { from { opacity:0; transform:rotate(-55deg) scale(.82); } to { opacity:1; transform:none; } }
@media (forced-colors:active) {
  .ring-track { stroke:GrayText; }
  .ring-value { stroke:Highlight; }
}
.statistics-layer-details>summary:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.statistics-layer-details>summary { padding-block:10px; font-weight:600; cursor:pointer; }
.statistics-layer-details>summary span { margin-inline-start:6px; font-size:.8rem; font-weight:400; color:var(--text-2); }
</style>
