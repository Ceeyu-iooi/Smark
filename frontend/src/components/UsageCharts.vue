<script setup>
import { computed, ref } from "vue";
import { dailyUsageRows } from "../charts/usageSeries.js";
import LingxiChart from "./charts/LingxiChart.vue";
const props = defineProps({ hours:Array, from:String, until:String, series: { type: Array, default: () => [] } });
const activity = ref("heatmap"), type = ref("area"),
  metric = ref("tokens"),
  range = ref(0);
const choices = [
  ["area", "面积"],
  ["line", "曲线"],
  ["bar", "柱状"],

];
const unit = computed(() =>
  metric.value === "rate" ? "%" : metric.value === "calls" ? "次" : "Token",
);
const end=computed(()=>props.until?new Date(Date.parse(props.until)-1):new Date());
const rows=computed(()=>dailyUsageRows(props.series,metric.value,range.value,end.value,props.from));
const calendar=computed(()=>{
  const rows=dailyUsageRows(props.series,'tokens',60,end.value);
  const first=props.from ? new Date(Date.parse(props.from)+28800000).toISOString().slice(0,10) : '';
  return rows.map(row=>row.date<first ? {...row,total:null,excluded:true} : row);
});
const totals=computed(()=>calendar.value.map(row=>row.total||0));
const hasData = computed(() => rows.value.some((row) => row.total != null));
const unitIndex=ref(0);
const peak=computed(()=>Math.max(1,...(props.hours||[]).map(bin=>bin[unitIndex.value])));
function hourlyValue(i) {
  const bin=props.hours?.[i];
  if(!bin?.[3])return "无调用";
  const known=bin[4+unitIndex.value];
  if(known===0)return "暂无数据";
  return (known<bin[3]?"部分已知 · ":"")+[bin[0].toLocaleString()+" Token","约 ¥"+bin[1]/1e6,bin[2]/1000+" 秒"][unitIndex.value];
}
</script>
<template>
  <div class="heat-pair">
  <section class="usage-dashboard">
    <header class="panel-heading"><h2>Token 活动 · 60 天</h2>
      <div class="segments" v-slide><button v-for="(label,key) in {heatmap:'平面',skyline:'3D'}" :key="key"
        :aria-pressed="activity===key" @click="activity=key">{{label}}</button></div>
    </header>
    <LingxiChart v-if="series.length" :key="activity" :type="activity" :rows="calendar" unit="Token" title="每日 Token 活动"/>
    <p v-else>暂无调用记录</p>
    <p class="muted" v-if="series.length">{{totals.reduce((n,v)=>n+v,0).toLocaleString()}} 已知 Token · {{totals.filter(Boolean).length}} 个用量日 · 峰值 {{Math.max(...totals).toLocaleString()}}</p>
    <div class="calendar-scale" v-if="calendar.length"><span>{{calendar[0].date}}</span>少 <i></i> 多<span>{{calendar.at(-1).date}}</span></div>
  </section>
  <section class="usage-dashboard hours">
    <header class="panel-heading"><h2>分时活跃</h2>
      <div class="segments" v-slide><button v-for="(name,i) in ['Token','费用','时长']" :aria-pressed="unitIndex===i" @click="unitIndex=i">{{name}}</button></div>
    </header>
    <div class="hour-map">
      <template v-for="(day,d) in '日一二三四五六'" :key="day">
        <span>周{{day}}</span><i v-for="h in 24" :key="h" :title="'周'+day+' '+(h-1)+' 时 · '+hourlyValue(d*24+h-1)"
          :style="{'--level':Math.sqrt((hours?.[d*24+h-1]?.[unitIndex]||0)/peak)*100+'%'}"/>
      </template>
      <span/><span v-for="h in 24">{{(h-1)%3?'':String(h-1).padStart(2,'0')}}</span>
    </div>
    <div class="calendar-scale"><span>北京时间 · 远程请求</span>少 <i/> 多</div>
  </section>
  </div>
  <section class="usage-dashboard">
    <header class="panel-heading">
      <div>
        <h2>每日用量趋势</h2>

      </div>
    </header>
    <div class="chart-toolbar">
      <div class="segments" v-slide><button v-for="(label,id) in {tokens:'Token',calls:'调用',rate:'缓存率'}" :key="id" :aria-pressed="metric===id" @click="metric=id">{{label}}</button></div>
      <div v-slide class="segments" aria-label="时间范围">
        <button v-for="days in [7,30,90,0]" :key="days" :aria-pressed="range === days"
          @click="range = days">{{ days ? days+' 天' : '最多一年' }}</button>
      </div>
      <div v-slide class="segments" aria-label="图表视图">
        <button
          v-for="[id, label] in choices"
          :key="id"
          :aria-pressed="type === id"
          :aria-selected="type === id"
          @click="type = id"
        >
          {{ label }}
        </button>
      </div>
    </div>
    <LingxiChart
      v-if="hasData"
      :rows="rows"
      :type="type"
      :unit="unit"
      title="每日模型用量"
    />
    <p v-else class="muted">这个时间范围没有已知用量记录</p>
    <p class="caption muted">无调用日记为 0，未上报的用量留空</p>
  </section>
</template>
