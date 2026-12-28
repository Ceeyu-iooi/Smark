<script setup>
import KeywordPortrait from "./KeywordPortrait.vue";
import EntityStack from "./EntityStack.vue";
import Distribution from "./Distribution.vue"
import { annotationCoverage, entityWindows } from "../dashboardModel.js";
import { computed, ref } from "vue";
import { taskNames } from "../api.js";

import AnimatedNumber from "./AnimatedNumber.vue";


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
const totalEntities = computed(() =>
  entityRows.value.reduce((sum, [, count]) => sum + count, 0),
);

const coverage = computed(() => annotationCoverage(props.statistics));
const progress = computed(() => coverage.value.ratio === null ? '—' :
  new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:1}).format(coverage.value.ratio));
const savedRows = computed(() => props.statistics?.recentEntities || []);
const windows = computed(() => entityWindows(savedRows.value.length));
const activeRange = computed(() => windows.value.includes(range.value) ? range.value : 0);
const displayedRows = computed(() => activeRange.value ? savedRows.value.slice(0, activeRange.value) : savedRows.value);
</script>
<template>
  <section class="page-heading">
    <div>
      <h1>标注统计</h1>
      <p class="muted">文本覆盖包含待保存的自动标注；实体与图层统计使用已保存快照。</p>
    </div>
    <button class="btn btn-outline-primary" @click="emit('refresh')">
      刷新统计
    </button>
  </section>
  <template v-if="statistics"
    ><section class="team-counts">
      <article>已标注文本<strong>{{coverage.annotated.toLocaleString()}}</strong>
        <div class="coverage-meter"><progress aria-label="已标注文本占比" :value="coverage.annotated" :max="coverage.total||1"/><span>{{progress}}</span></div></article>
      <article>待标注文本<strong>{{coverage.pending.toLocaleString()}}</strong></article>
      <article>实体出现<strong>{{totalEntities.toLocaleString()}}</strong></article>
      <article>标注条目<strong>{{Object.values(statistics.itemCounts||{}).reduce((n,v)=>n+v,0).toLocaleString()}}</strong></article>
    </section>
    <div v-if="!statistics.savedCount" class="empty-state surface">
      <h2>保存第一份标注，发现更多信息。</h2>
      <p class="muted">保存后的实体、词性和关键词将在这里展示。</p>
    </div>
    <div v-else class="statistics-grid">
      <article class="surface chart-panel" v-reveal>
        <h2>实体构成</h2>

        <div v-if="!entityRows.length" class="empty-state caption">
          当前保存结果中没有实体。
        </div>
        <div v-else class="entity-chart">
          <Distribution :rows="entityRows" standard/>
        </div>
        <p class="caption muted mt-3 mb-0">按出现位置计数，允许嵌套实体。</p>
      </article>
      <article class="surface chart-panel" v-reveal="1">
        <div class="panel-heading">
          <h2>逐篇实体构成</h2>
          <nav v-if="windows.length>1" class="entity-window" aria-label="逐篇实体统计范围">
            <button v-for="n in windows" :key="n" type="button" :aria-pressed="activeRange===n" @click="range=n">{{n ? n+' 篇' : '全部'}}</button>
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
.coverage-meter{display:flex;align-items:center;gap:8px;font-variant-numeric:tabular-nums;font-size:.8rem}
.coverage-meter progress{width:min(130px,70%);height:6px;border:0;border-radius:8px;overflow:hidden;background:var(--bg-muted)}
.coverage-meter progress::-webkit-progress-bar{background:var(--bg-muted)}
.coverage-meter progress::-webkit-progress-value{background:linear-gradient(90deg,#426aeb,#41a3ef);border-radius:inherit}
.coverage-meter progress::-moz-progress-bar{background:var(--accent)}

.statistics-layer-details>summary:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.statistics-layer-details>summary { padding-block:10px; font-weight:600; cursor:pointer; }
.statistics-layer-details>summary span { margin-inline-start:6px; font-size:.8rem; font-weight:400; color:var(--text-2); }
</style>
