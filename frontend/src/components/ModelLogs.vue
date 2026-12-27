<script setup>
import {defineAsyncComponent} from "vue";
const LogCalendar=defineAsyncComponent(()=>import("./LogCalendar.vue"));
function chooseDates(a,b){start.value=a;end.value=b;selectRange(period.value);}
import { computed, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { request, taskNames } from "../api.js";
import LingxiChart from "./charts/LingxiChart.vue";
import UsageCharts from "./UsageCharts.vue";
import AnimatedNumber from "./AnimatedNumber.vue";
const data = ref(null),
  busy = ref(true),
  error = ref(""),
  expanded = ref(null);
const filters = reactive({
  provider: "", dataset:"", from:"", until:"",
  model: "",
  state: "",
  cache: "",
  query: "",
  sort: "time",
  page: 1,
  size: 20,
});
const hasFilters = computed(() => [filters.provider, filters.dataset, filters.from, filters.until, filters.model, filters.state, filters.cache, filters.query].some(Boolean));
let sequence = 0,
  timer,
  resettingPage = false;
const options = ref({});
const summary = computed(() => data.value?.summary || {});
async function load() {
  const current = ++sequence;
  busy.value = true;
  error.value = "";
  try {
    const result = await request("/model-logs?" + new URLSearchParams({...filters}), {cache:"no-store"});
    if (current === sequence) { data.value = result; options.value = {datasets:result.datasets,models:result.models,providers:result.providers}; }
  } catch (e) {
    if (current === sequence) { data.value = null; error.value = e.message; }
  } finally {
    if (current === sequence) busy.value = false;
  }
}
watch(
  () => [
    filters.provider, filters.dataset, filters.from, filters.until,
    filters.model,
    filters.state,
    filters.cache,
    filters.query,
    filters.sort,
  ],
  () => {
    sequence++;
    busy.value = true;
    expanded.value = null;
    if (filters.page !== 1) {
      resettingPage = true;
      filters.page = 1;
    }
    clearTimeout(timer);
    timer = setTimeout(load, filters.query ? 180 : 0);
  },
);
watch(
  () => filters.page,
  () => {
    if (resettingPage) {
      resettingPage = false;
      return;
    }
    clearTimeout(timer);
    load();
  },
);
onMounted(load);
onUnmounted(() => {
  sequence++;
  clearTimeout(timer);
});
const displayTime = (value) =>
  value ? new Date(value).toLocaleString("zh-CN", { hour12: false,timeZone:"Asia/Shanghai" }) : "—";
const period = ref("全部"), start = ref(""), end = ref("");
const dateLabel = date => new Date(date+28800000).toISOString().slice(0,10);
function selectRange(label) {
  period.value = label;
  const now = Date.now(), day = 86400000;
  const today = Date.parse(dateLabel(now)+"T00:00:00+08:00");
  const monday = (new Date(today+28800000).getUTCDay()+6)%7;
  const dates = {"今天":today,"本周":today-monday*day,"本月":today-(Number(dateLabel(now).slice(-2))-1)*day,
    "24H":now-day,"7D":today-6*day,"30D":today-29*day,"90D":today-89*day};
  filters.from = label==="自定义" ? (start.value ? new Date(start.value+"T00:00:00+08:00").toISOString() : "")
    : label==="全部" ? "" : new Date(dates[label]).toISOString();
  filters.until = label==="自定义" && end.value ? new Date(Date.parse(end.value+"T00:00:00+08:00")+day).toISOString() : label==="全部" || label==="自定义" ? "" : new Date(label==="24H"?now:today+day).toISOString();
}
function groups(values, names={}) {
  return Object.entries(values || {}).filter(([,total])=>total>0)
    .map(([key,total])=>({model:names[key] || key,total})).sort((a,b)=>b.total-a.total);
}
function order(key) { filters.sort = filters.sort===key ? "-"+key : key; }
function formatDataset(label) {
  return String(label).replace(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d+)?Z$/, "$1 $2 UTC");
}
</script>
<template>
  <section class="model-logs">
    <div class="panel-toolbar">
      <div>
        <h1>用量统计</h1>

      </div>
      <button class="btn btn-outline-primary" :disabled="busy" @click="load">
        {{ busy ? "刷新中…" : "刷新记录" }}
      </button>
    </div>
    <p v-if="error" class="feedback error-feedback" role="alert">{{ error }}</p>
    <Skeleton v-if="busy && !data" layout="usage"/><template v-else><div class="period-buttons"><div class="segments" v-slide>
      <button v-for="label in ['今天','本周','本月','24H','7D','30D','90D','全部','自定义']" :key="label"
        :aria-pressed="label===period" @click="selectRange(label)">{{label}}</button>
      </div><template v-if="period==='自定义'">
        <LogCalendar :start="start" :end="end" @choose="chooseDates"/>
      </template>
      <label class="dataset-picker">文本集<select v-model="filters.dataset" class="form-select"><option value="">全部</option>
        <option v-for="(label,id) in options.datasets" :key="id" :value="id">{{formatDataset(label)}}</option></select></label>
    </div>
    <div v-if="data" class="log-summary" :aria-busy="busy" :style="{opacity:busy ? .55 : 1}">
      <article>
        <span>总 Token（已知）</span><strong><AnimatedNumber :value="summary.promptTokens + summary.completionTokens" /></strong>
      </article>
      <article>
        <span>输入 Token（已知）</span><strong><AnimatedNumber :value="summary.promptTokens" /></strong>
      </article>
      <article>
        <span>输出 Token（已知）</span><strong><AnimatedNumber :value="summary.completionTokens" /></strong>
      </article>
      <article>
        <span>输入缓存率（已上报）</span
        ><strong>{{
          summary.measuredInput > 0
            ? ((summary.measuredHits / summary.measuredInput) * 100).toFixed(1) +
              "%"
            : summary.calls ? "未上报" : "—"
        }}</strong>
      </article>
      <article>
        <span>等效 API 价值</span>
        <strong>{{ summary.equivalentApiValue == null ? "—" : "￥" + summary.equivalentApiValue.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 6 }) }}</strong>
        <small class="muted"><a :href="summary.pricingSource" target="_blank" rel="noreferrer">DeepSeek 峰谷估算</a><template v-if="summary.unpricedCalls"> · {{ summary.unpricedCalls }} 次未计价</template></small>
      </article>
    </div>
    <div v-if="data" class="reuse-summary">
      <span>本地复用 <b>{{ summary.localHits }}</b> 次</span>
      <span>远程请求 <b>{{ summary.calls }}</b> 次</span>
      <span v-if="summary.measuredInput">命中 {{summary.measuredHits.toLocaleString()}} / {{summary.measuredInput.toLocaleString()}} 输入 Token</span>
      <span v-if="summary.unknownCacheUsage">{{summary.unknownCacheUsage}} 次缓存用量未知</span>

    </div>
    <UsageCharts :from="filters.from" :hours="data.hourlySeries" :until="filters.until" v-if="data" :series="data.dailySeries || []" />
    <div v-if="data" class="usage-shares">
      <section v-for="(rows,title) in {'模型用量占比':groups(data.modelTokens),'文本集用量占比':groups(data.setTokens,data.datasets)}" :key="title">
        <h2>{{title}}</h2>
        <LingxiChart v-if="rows.length" :groups="rows" type="donut" unit="Token" :title="title"/>
        <p v-else>没有可统计的 Token</p>
      </section>
    </div>
    <section class="surface">
      <div class="log-filters">
        <label
          >供应商<select v-model="filters.provider" class="form-select">
            <option value="">全部</option>
            <option v-for="provider in options.providers" :key="provider">
              {{ provider }}
            </option>
          </select></label
        ><label
          >模型<select v-model="filters.model" class="form-select">
            <option value="">全部</option>
            <option v-for="model in options.models" :key="model">
              {{ model }}
            </option>
          </select></label
        ><label
          >状态<select v-model="filters.state" class="form-select">
            <option value="">全部</option>
            <option value="success">成功</option>
            <option value="failed">失败</option>
            <option value="running">执行中</option>
          </select></label
        ><label
          >来源<select v-model="filters.cache" class="form-select">
            <option value="">全部</option>
            <option value="remote">远程调用</option>
            <option value="hit">供应商缓存命中</option>
            <option value="miss">供应商缓存未命中</option>
            <option value="unknown">供应商缓存用量未知</option>
            <option value="local">本地缓存</option>
          </select></label
        ><label
          >查询<input
            v-model="filters.query"
            type="search"
            class="form-control"
            placeholder="模型 / 请求 ID"
        /></label>
      </div>
      <p v-if="busy" class="caption log-refresh" role="status">
        正在更新筛选结果…
      </p>
      <div class="log-table-wrap" :aria-busy="busy" tabindex="0" role="region" aria-label="模型调用记录">
        <table class="log-table">
          <caption class="visually-hidden">模型调用记录，选择列标题可更改排序。</caption>
          <thead>
            <tr>
              <th v-for="(label,key) in {time:'时间 / 供应商',model:'模型 / 任务',state:'状态',duration:'耗时',input:'输入 / 输出',cache:'缓存'}" :key="key" scope="col" :aria-sort="filters.sort===key ? 'descending' : filters.sort==='-'+key ? 'ascending' : undefined">
                <button class="log-sort" @click="order(key)">{{label}} <span aria-hidden="true">{{filters.sort===key?'↓':filters.sort==='-'+key?'↑':'↕'}}</span></button>
              </th>
              <th scope="col">详情</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="row in data?.rows" :key="row.id"
              ><tr class="log-record" :class="{ inspecting: expanded === row.id }">
                <td>
                  {{ displayTime(row.startedAt)
                  }}<small>{{ row.provider }}</small>
                </td>
                <td>
                  {{ row.model
                  }}<small>{{
                    Array.isArray(row.tasks) ? row.tasks.map(task => task === "assistant" ? "标注助手" : taskNames[task] || task).join("、") : "—"
                  }}</small>
                </td>
                <td>
                  <span class="quiet-badge" :class="'log-state-' + row.state">{{
                    row.state === "success"
                      ? "成功"
                      : row.state === "failed"
                        ? "失败"
                        : "执行中"
                  }}</span>
                </td>
                <td>
                  {{
                    row.durationMs === null
                      ? "—"
                      : `${(row.durationMs / 1000).toFixed(2)} s`
                  }}
                </td>
                <td>
                  {{ row.promptTokens ?? "—" }} /
                  {{ row.completionTokens ?? "—" }}
                </td>
                <td>
                  {{
                    row.cache === "local"
                      ? "本地复用"
                      : row.cachedTokens == null
                        ? "未提供"
                        : `${row.cachedTokens} tokens`
                  }}
                  <span class="cache-share" v-if="row.cache !== 'local' && row.promptTokens > 0 && row.cachedTokens != null" :class="{miss: row.cachedTokens===0}"
                    title="命中量占本次输入的比例">{{(100*row.cachedTokens/row.promptTokens).toFixed(1)}}%</span>
                </td>
                <td>
                  <button
                    class="text-action log-inspect"
                    :aria-controls="expanded === row.id ? 'log-detail-'+row.id : undefined"
                    :aria-label="(expanded === row.id ? '收起' : '展开')+row.model+'调用详情'"
                    :aria-expanded="expanded === row.id"
                    @click="expanded = expanded === row.id ? null : row.id"
                  >
                    {{ expanded === row.id ? "收起" : "展开" }}
                  </button>
                </td>
              </tr>
              <tr v-if="expanded === row.id">
                <td colspan="7">
                  <dl class="log-detail" :id="'log-detail-'+row.id">
                    <div>
                      <dt>调用 ID</dt>
                      <dd>{{ row.id }}</dd>
                    </div>
                    <div>
                      <dt>任务 ID</dt>
                      <dd>{{ row.jobId || "独立调用" }}</dd>
                    </div>
                    <div>
                      <dt>实际模型</dt>
                      <dd>{{ row.resolvedModel || row.model }}</dd>
                    </div>
                    <div>
                      <dt>诊断</dt>
                      <dd>{{ row.errorCode || "无错误" }}</dd>
                    </div>
                    <div>
                      <dt>提示版本</dt>
                      <dd>{{ row.promptVersion }}</dd>
                    </div>
                    <div v-if="row.cache!=='local'">
                      <dt>供应商缓存{{row.thinking===true?' · 深度思考':''}}</dt>
                      <dd v-if="row.cacheEvidence==='conflict'">供应商返回的计数不一致，已排除</dd>
                      <dd v-else>{{ row.cachedTokens == null ? '未上报' : row.cachedTokens === 0 ? '本次未命中。同一模型、思考模式和原文前缀更有利于复用，实际命中由供应商决定。' : '命中 '+row.cachedTokens+' tokens' }}</dd>
                    </div>
                  </dl>
                </td>
              </tr></template
            >
          </tbody>
        </table>
        <div v-if="data && !data.total" class="empty-state">
          {{
            hasFilters
              ? "没有匹配的调用记录。"
              : "尚无模型调用。"
          }}
        </div>
      </div>
      <div v-if="data" class="pagination-bar">
        <span>{{ data.total }} 条记录</span
        ><button
          class="utility-button"
          :disabled="busy || filters.page <= 1"
          @click="filters.page--"
        >
          上一页</button
        ><span
          >{{ filters.page }} /
          {{ Math.max(1, Math.ceil(data.total / data.size)) }}</span
        ><button
          class="utility-button"
          :disabled="busy || filters.page * data.size >= data.total"
          @click="filters.page++"
        >
          下一页
        </button>
      </div>
    </section>
    <p v-if="summary.unknownUsage" class="caption muted">{{summary.unknownUsage}} 条请求缺少完整用量</p>
    </template>
  </section>
</template>

<style scoped>
.log-table-wrap:focus-visible, .log-table :is(.log-sort,.log-inspect):focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
.model-logs .log-table .log-sort { display:inline-flex; align-items:center; gap:6px; color:inherit; }
.log-sort span { color:var(--text-2); font-variant-numeric:tabular-nums; }
th[aria-sort] .log-sort span { color:var(--accent); }
.cache-share.miss{background:transparent;color:var(--text-2);padding-inline:0}
.cache-share{display:inline-block;margin-left:6px;font-size:12px;line-height:1.5;padding:2px 6px;background:var(--accent-soft);color:var(--accent);border-radius:7px}
.log-record { font-variant-numeric:tabular-nums; }
.log-record:is(:hover,:focus-within) { background:var(--bg-subtle); }
.log-record.inspecting { background:var(--accent-soft); }
.log-inspect { white-space:nowrap; }
.log-detail { margin:0; border-inline-start:2px solid var(--accent); padding-inline-start:12px; }
.log-detail dd { overflow-wrap:anywhere; }
</style>
