<script setup>
import { computed } from "vue";
import AppIcon from "./AppIcon.vue";
import LingxiChart from "./charts/LingxiChart.vue";
import AnimatedNumber from "./AnimatedNumber.vue";
import { dashboardModel } from "../dashboardModel.js";
import DashboardActivityHours from "./DashboardActivityHours.vue";
import TeamActivity from "./TeamActivity.vue";

const props = defineProps({
  documents: Array,
  jobs: Array,
  statistics: Object,
});
const emit = defineEmits(["navigate", "open", "create"]);
const model = computed(() =>
  dashboardModel(props.documents, props.jobs, props.statistics),
);
const running = computed(() => model.value.running);
const annotatedShare = computed(() => model.value.annotation.ratio);
const waiting=computed(()=>props.jobs.filter(job=>job.state==="queued").length);

const entities = computed(() => model.value.entities);
const entityTotal = computed(() => model.value.entityTotal);
</script>

<template>
  <div class="dashboard">
    <section class="dashboard-heading">
      <div>
        <small>工作空间概览</small>
        <h1>开始今天的标注</h1>
      </div>
      <div class="dashboard-actions">
        <button
          class="dashboard-icon-button"
          aria-label="搜索文本"
          title="搜索文本"
          @click="emit('navigate', 'library')"
        >
          <AppIcon name="search" /></button
        ><button
          class="dashboard-secondary"
          @click="emit('navigate', 'statistics')"
        >
          查看统计</button
        ><button class="dashboard-accent" @click="emit('create')">
          <AppIcon name="plus" />新建文本
        </button>
      </div>
    </section>
    <section class="dashboard-grid" aria-label="工作空间数据">
      <article class="dashboard-balance">
        <div class="balance-top">
          <div class="balance-label">文本总数 <AppIcon name="file" /></div>
          <strong><AnimatedNumber :value="model.activeCount" /></strong
          ><span class="balance-caption">当前未归档文本</span>
          <div class="balance-actions">
            <button @click="emit('navigate', 'library')">
              <AppIcon name="library" />打开文本库</button
            ><button @click="emit('create')">
              <AppIcon name="plus" />新建文本
            </button>
          </div>
        </div>
        <div class="balance-details">
          <div>
            <span>已标注文本</span><strong><AnimatedNumber :value="model.annotation.annotated"/></strong>
          </div>
          <div>
            <span>待标注文本</span><strong><AnimatedNumber :value="model.annotation.pending"/></strong>
          </div>
        </div>
      </article>
      <article class="dashboard-summary">
        <div class="summary-block">
          <div class="summary-head">
            <AppIcon name="layers" /><button
              @click="emit('navigate', 'statistics')"
            >
              统计详情 <AppIcon name="arrow" />
            </button>
          </div>
          <span>文本标注率</span><strong><AnimatedNumber v-if="annotatedShare!==null" :value="annotatedShare" :format="{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1}"/><template v-else>—</template></strong>
          <div class="save-track" aria-hidden="true"><i :style="{width:((annotatedShare || 0)*100)+'%'}"/></div>
        </div>
        <div class="summary-block">
          <div class="summary-head">
            <AppIcon name="jobs" /><button @click="emit('navigate', 'jobs')">
              查看队列 <AppIcon name="arrow" />
            </button>
          </div>
          <span>自动标注</span><strong><AnimatedNumber :value="running"/></strong><small>执行中 {{running-waiting}} · 排队 {{waiting}}</small>
        </div>
      </article>
      <TeamActivity @open="emit('open',$event)" @team="emit('navigate','collaboration')"/>
      <DashboardActivityHours/>
      <article class="dashboard-panel dashboard-entities">
        <div class="panel-heading">
          <div>
            <h2>实体类别</h2>
            <p>已保存快照中的实体</p>
          </div>
          <button
            class="dashboard-link"
            @click="emit('navigate', 'statistics')"
          >
            详情 <AppIcon name="arrow" />
          </button>
        </div>
        <LingxiChart
          v-if="entityTotal"
          type="donut"
          :groups="
            entities.map((item) => ({ model: item.name, total: item.value }))
          "
          unit="处"
          title="实体类别"
          legend-label="实体类别图例"
        />
        <p v-else class="dashboard-empty">暂无已保存实体</p>
      </article>
    </section>
  </div>
</template>

<style scoped>
.dashboard-grid { --overview-plot-height: clamp(190px, 19vw, 285px); }
.dashboard-entities { container-type: inline-size; }
.dashboard-entities :deep(.lingxi-chart) {
  display: grid;
  align-content: center;
  flex: 1;
  margin-block: 0;
}
.dashboard-entities :deep(.usage-pie-layout) {
  grid-template-columns: minmax(0, 0.85fr) minmax(9.25rem, 1fr);
  gap: clamp(8px, 2.8cqi, 18px);
}
.dashboard-entities :deep(.usage-legend) {
  max-block-size: var(--overview-plot-height);
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  padding: 2px;
  align-content: start;
  gap: 3px;
}
.dashboard-entities :deep([data-pie-legend]) {
  min-block-size: 32px;
  grid-template-columns: minmax(0, 1fr) max-content max-content;
  gap: 8px;
}
.dashboard-entities :deep(.usage-model-provider:empty) { display: none; }
@container (max-width: 285px) {
  .dashboard-entities :deep(.usage-pie-layout) { grid-template-columns: minmax(0, 1fr); }
  .dashboard-entities :deep(.usage-donut) { max-inline-size: 112px; }
  .dashboard-entities :deep(.usage-legend) { max-block-size: 152px; }
}
</style>
