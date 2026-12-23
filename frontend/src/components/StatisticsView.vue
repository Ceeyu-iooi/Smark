<script setup>
import Distribution from "./Distribution.vue"
import { computed, ref, watch } from "vue";
import { entityNames, posNames, taskNames } from "../api.js";
import PointerTip from "./PointerTip.vue";
import AnimatedNumber from "./AnimatedNumber.vue";


const tip = ref(null);
function showTip(event, label, count) {
  const rectangle = event.currentTarget.getBoundingClientRect();
  tip.value = {
    x: event.clientX ?? rectangle.left,
    y: event.clientY ?? rectangle.bottom,
    label,
    count,
  };
}
const props = defineProps({ statistics: Object });
const emit = defineEmits(["refresh"]);
const activeKeyword = ref(null),
  activeCoverage = ref(null);
watch(
  () => props.statistics,
  (current) => {
    if (activeKeyword.value)
      activeKeyword.value =
        current?.keywords?.find(
          (item) => item.itemText === activeKeyword.value.itemText,
        ) || null;
  },
);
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

const percentage = (count, total) =>
  total ? `${((count / total) * 100).toFixed(1)}%` : "0%";
</script>
<template>
  <section class="page-heading">
    <div>
      <h1>标注统计</h1>
      <p class="muted">当前修订的已保存结果。</p>
    </div>
    <button class="btn btn-outline-primary" @click="emit('refresh')">
      刷新统计
    </button>
  </section>
  <template v-if="statistics"
    ><section class="team-counts">
      <article>已保存文本<strong>{{statistics.savedCount.toLocaleString()}}</strong><progress :value="statistics.savedCount" :max="statistics.documentCount||1"/>{{percentage(statistics.savedCount,statistics.documentCount)}}</article>
      <article>尚未保存<strong>{{(statistics.documentCount-statistics.savedCount).toLocaleString()}}</strong></article>
      <article>实体出现<strong>{{totalEntities.toLocaleString()}}</strong></article>
      <article>标注条目<strong>{{Object.values(statistics.itemCounts||{}).reduce((n,v)=>n+v,0).toLocaleString()}}</strong></article>
    </section>
    <div v-if="!statistics.savedCount" class="empty-state surface">
      <h2>保存第一份标注，发现更多信息。</h2>
      <p class="muted">自动候选和人工草稿不计入统计。</p>
    </div>
    <div v-else class="statistics-grid" @pointerleave="tip = null">
      <article class="surface chart-panel" v-reveal>
        <h2>实体构成</h2>

        <div v-if="!entityRows.length" class="empty-state caption">
          当前保存结果中没有实体。
        </div>
        <div v-else class="entity-chart">
          <Distribution :rows="entityRows"/>
        </div>
        <p class="caption muted mt-3 mb-0">按出现位置计数，允许嵌套实体。</p>
      </article>
      <article class="surface chart-panel" v-reveal="1">
        <h2>标注层覆盖</h2>
        <p class="caption muted chart-selection">
          以 {{ statistics.savedCount }} 份已保存文本为范围
        </p>
        <div class="coverage-tiles">
          <button
            v-for="(name, task) in taskNames"
            :key="task"
            class="coverage-tile"
            :class="{ active: activeCoverage === task }"
            :style="{
              '--coverage': `${((statistics.coverage[task] || 0) / statistics.savedCount) * 100}%`,
            }"
            :aria-pressed="activeCoverage === task"
            @click="activeCoverage = task"
            :title="`${name}已覆盖 ${statistics.coverage[task] || 0} / ${statistics.savedCount} 份已保存文本`"
          >
            <span class="coverage-name">{{ name }}</span
            ><strong class="coverage-value">{{
              percentage(statistics.coverage[task] || 0, statistics.savedCount)
            }}</strong
            ><small
              >{{ (statistics.coverage[task] || 0) }} /
              {{ statistics.savedCount }} 份</small
            >
            <i class="coverage-meter" aria-hidden="true"></i>
          </button>
        </div>
        <p class="caption muted mt-3 mb-0" aria-live="polite">
          {{
            activeCoverage
              ? `${taskNames[activeCoverage]}覆盖 ${statistics.coverage[activeCoverage] || 0} 份，另有 ${statistics.savedCount - (statistics.coverage[activeCoverage] || 0)} 份保存文本未覆盖该层。`
              : ""
          }}
          覆盖率不表示准确率。
        </p>
      </article>
      <article class="surface chart-panel" v-reveal="2">
        <h2>词性分布</h2>

        <p v-if="!posRows.length" class="muted caption">暂无保存的词性结果。</p>
        <div v-if="posRows.length"><Distribution flow :rows="posRows"/></div>
      </article>
      <article class="surface chart-panel" v-reveal="3">
        <h2>关键词频次</h2>
        <p v-if="!statistics.keywords.length" class="muted caption">
          暂无保存的关键词。
        </p>
        <ol class="keyword-ranking keyword-cloud">
          <li
            v-for="(keyword, index) in statistics.keywords.slice(0, 12)"
            :key="keyword.itemText"
          >
            <button
              class="keyword-chart-button"
              :style="{
                '--keyword-scale':
                  0.85 + (0.45 * keyword.count) / statistics.keywords[0].count,
              }"
              :class="{ active: activeKeyword?.itemText === keyword.itemText }"
              @pointermove="
                activeKeyword = keyword;
                showTip($event, keyword.itemText, keyword.count);
              "
              @pointerleave="tip = null"
              @focus="activeKeyword = keyword; showTip($event, keyword.itemText, keyword.count)"
              @blur="tip = null"
              @click="activeKeyword = keyword"
            >
              <small>{{ String(index + 1).padStart(2, "0") }}</small
              ><span>{{ keyword.itemText }}</span>
              <strong>{{ keyword.count }} <small>次</small></strong>
            </button>
          </li>
        </ol>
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
  ><PointerTip :anchor="tip"
    ><strong>{{ tip?.label }}</strong>
    <p>{{ tip?.count }} 次</p></PointerTip
  >
</template>

<style scoped>
.statistics-grid .coverage-tiles { grid-template-columns:repeat(auto-fit,minmax(min(100%,8rem),1fr)); gap:8px; }
.statistics-grid .coverage-tile { display:grid; grid-template-columns:auto 1fr; align-items:baseline; justify-items:start; gap:4px 8px; text-align:start; border:1px solid var(--line); background:var(--bg); padding:10px 12px; transition:border-color .15s,background-color .15s; }
.coverage-tile .coverage-name { color:var(--text); font-weight:600; }
.statistics-grid .coverage-tile .coverage-value { width:auto; height:auto; display:inline; justify-self:end; background:none; color:var(--text); font-size:.87rem; font-variant-numeric:tabular-nums; }
.coverage-tile small,.coverage-meter { grid-column:1/-1; }
.coverage-meter { justify-self:stretch; height:3px; border-radius:2px; overflow:hidden; background:var(--line); }
.coverage-meter::after { content:""; display:block; width:var(--coverage); max-width:100%; height:100%; background:var(--accent); }
.statistics-grid .coverage-tile:is(:hover,[aria-pressed=true]) { border-color:var(--accent-line); background:var(--accent-soft); }
.statistics-grid .coverage-tile:focus-visible, .statistics-layer-details>summary:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.statistics-layer-details>summary { padding-block:10px; font-weight:600; cursor:pointer; }
.statistics-layer-details>summary span { margin-inline-start:6px; font-size:.8rem; font-weight:400; color:var(--text-2); }
@media(prefers-reduced-motion:reduce) { .statistics-grid .coverage-tile { transition:none; } }
[data-motion=reduced] .coverage-tile { transition:none; }
</style>
