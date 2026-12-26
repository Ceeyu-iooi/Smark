<script setup>
import KeywordPortrait from "./KeywordPortrait.vue";
import EntityStack from "./EntityStack.vue";
import Distribution from "./Distribution.vue"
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
    <div v-else class="statistics-grid">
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
        <div class="panel-heading">
          <h2>逐篇实体构成</h2>
          <select v-model.number="range" aria-label="统计篇数" class="form-select form-select-sm w-auto">
            <option v-for="n in [20,50,100,0]" :key="n" :value="n">{{n?'最近 '+n+' 篇':'全部'}}</option>
          </select>
        </div>
        <EntityStack :rows="(statistics.recentEntities || []).slice(0,range||undefined)"/>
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
.statistics-layer-details>summary:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.statistics-layer-details>summary { padding-block:10px; font-weight:600; cursor:pointer; }
.statistics-layer-details>summary span { margin-inline-start:6px; font-size:.8rem; font-weight:400; color:var(--text-2); }
</style>
