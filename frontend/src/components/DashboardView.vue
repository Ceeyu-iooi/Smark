<script setup>
import { computed } from "vue";
import AppIcon from "./AppIcon.vue";
import LingxiChart from "./charts/LingxiChart.vue";
import AnimatedNumber from "./AnimatedNumber.vue";
import { dashboardModel } from "../dashboardModel.js";
import LayerFlow from "./LayerFlow.vue";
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
const savedShare=computed(()=>model.value.activeCount?model.value.savedCount/model.value.activeCount*100:null);
const waiting=computed(()=>props.jobs.filter(job=>job.state==="queued").length);
const rows = computed(() => model.value.rows);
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
            <span>已有快照</span><strong><AnimatedNumber :value="model.savedCount"/></strong>
          </div>
          <div>
            <span>尚无快照</span><strong><AnimatedNumber :value="Math.max(0,model.activeCount-model.savedCount)"/></strong>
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
          <span>快照保存率</span><strong><AnimatedNumber v-if="savedShare!==null" :value="savedShare/100" :format="{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1}"/><template v-else>—</template></strong>
          <div class="save-track" aria-hidden="true"><i :style="{width:(savedShare||0)+'%'}"/></div>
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
      <article class="dashboard-panel dashboard-distribution">
        <div class="panel-heading">
          <div>
            <h2>标注图层</h2>
            <p>当前修订的已保存条目</p>
          </div>
          <button
            class="dashboard-link"
            @click="emit('navigate', 'statistics')"
          >
            查看统计 <AppIcon name="arrow" />
          </button>
        </div>
        <LayerFlow v-if="rows.length" :statistics="statistics"/>
        <p v-else class="dashboard-empty">
          保存词性、命名实体等标注后，即可查看分支。
        </p>
      </article>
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
        />
        <p v-else class="dashboard-empty">暂无已保存实体</p>
      </article>
    </section>
  </div>
</template>
