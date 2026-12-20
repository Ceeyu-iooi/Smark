<script setup>
import { computed } from "vue";
import AppIcon from "./AppIcon.vue";
import LingxiChart from "./charts/LingxiChart.vue";
import AnimatedNumber from "./AnimatedNumber.vue";
import { dashboardModel } from "../dashboardModel.js";
import { indexDocumentStatus } from "../annotationPresentation.js";

const props = defineProps({
  documents: Array,
  jobs: Array,
  statistics: Object,
});
const emit = defineEmits(["navigate", "open", "create"]);
const model = computed(() =>
  dashboardModel(props.documents, props.jobs, props.statistics),
);
const recent = computed(() => model.value.recent);
const statuses = computed(() => indexDocumentStatus(recent.value, props.jobs));
const running = computed(() => model.value.running);
const failed = computed(() => model.value.failed);
const rows = computed(() => model.value.rows);
const entities = computed(() => model.value.entities);
const entityTotal = computed(() => model.value.entityTotal);
function date(value) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? "—"
    : new Intl.DateTimeFormat("zh-CN", {
        month: "2-digit",
        day: "2-digit",
      }).format(parsed);
}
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
            <span>已保存快照</span><strong>{{ model.savedCount.toLocaleString() }}</strong>
          </div>
          <div>
            <span>未保存快照</span
            ><strong>{{
              Math.max(0, model.activeCount - model.savedCount).toLocaleString()
            }}</strong>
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
          <span>已保存标注文本</span
          ><strong>{{ statistics?.savedCount ?? 0 }}</strong
          ><small>份文本</small>
        </div>
        <div class="summary-block">
          <div class="summary-head">
            <AppIcon name="jobs" /><button @click="emit('navigate', 'jobs')">
              查看任务 <AppIcon name="arrow" />
            </button>
          </div>
          <span>进行中的任务</span><strong>{{ running }}</strong
          ><small v-if="failed">{{ failed }} 项需关注</small
          ><small v-else>暂无失败或中断</small>
        </div>
      </article>
      <article class="dashboard-panel dashboard-recent">
        <div class="panel-heading">
          <div>
            <h2>最近文本</h2>
            <p>按最近更新排序</p>
          </div>
          <button class="dashboard-link" @click="emit('navigate', 'library')">
            全部文本 <AppIcon name="arrow" />
          </button>
        </div>
        <div class="dashboard-table-wrap">
          <table>
            <thead>
              <tr>
                <th>更新</th>
                <th>标题</th>
                <th>状态</th>
                <th><span class="visually-hidden">操作</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="document in recent" :key="document.id">
                <td>{{ date(document.updatedAt) }}</td>
                <td>
                  <button
                    class="document-link"
                    @click="emit('open', document.id)"
                  >
                    {{ document.title }}
                  </button>
                </td>
                <td>
                  <span
                    class="status-dot"
                    :class="{ saved: document.currentSnapshotId }"
                  ></span
                  >{{ statuses.get(document.id) }}
                </td>
                <td>
                  <button
                    class="table-open"
                    :aria-label="`打开 ${document.title}`"
                    @click="emit('open', document.id)"
                  >
                    <AppIcon name="arrow" />
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-if="!recent.length" class="dashboard-empty">
            还没有文本，创建或导入后会显示在这里。
          </p>
        </div>
      </article>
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
        <LingxiChart
          v-if="rows.length"
          type="bar"
          :rows="
            rows.map((item) => ({
              date: item.name,
              label: item.name,
              total: item.value,
            }))
          "
          unit="条"
          title="标注图层"
        />
        <p v-else class="dashboard-empty">
          保存标注后，这里会展示各图层条目数。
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
