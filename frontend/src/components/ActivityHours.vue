<script setup>
import { computed, ref } from 'vue';
const props=defineProps({hours:Array, period:{type:String,default:'全部时段'}, loading:Boolean, error:String, unreadableCount:Number});
defineEmits(['retry']);
const labels=['Token','费用','时长'], weekdays=['日','一','二','三','四','五','六'];
const metric=ref(0), current=ref(0), inspected=ref(false);
const grid=computed(()=>Array.from({length:168},(_,i)=>props.hours?.[i] || []));
const count=computed(()=>grid.value.reduce((sum,bin)=>sum+(bin[3]||0),0));
const peak=computed(()=>Math.max(1,...grid.value.map(bin=>bin[metric.value]||0)));
const empty=computed(()=>!props.loading&&!props.error&&!count.value);
function value(i){
  const b=grid.value[i], m=metric.value, h=String(i%24).padStart(2,'0');
  const prefix='周'+weekdays[Math.floor(i/24)]+' '+h+':00 · ';
  if(!b[3])return prefix+'无调用';
  if(!b[4+m])return prefix+'未上报'+labels[m];
  const n=b[m], formatted=m===0?n.toLocaleString()+' Token':m===1?'约 ¥'+Number((n/1e6).toFixed(6)):(n/1000).toLocaleString()+' 秒';
  return prefix+(b[4+m]<b[3]?'部分已知 · ':'')+formatted;
}
function select(i){current.value=i;inspected.value=true}
function key(e){
 const offsets={ArrowRight:1,ArrowLeft:-1,ArrowDown:24,ArrowUp:-24};
 if(e.key in offsets){e.preventDefault();select(Math.min(167,Math.max(0,current.value+offsets[e.key])))}
 else if(e.key==='Home'||e.key==='End'){e.preventDefault();select(e.key==='Home'?0:167)}
}
</script>
<template>
  <article class="usage-dashboard hours">
    <header class="panel-heading"><h2>分时活跃</h2>
      <div class="segments" v-slide aria-label="分时指标"><button v-for="(name,i) in labels" :key="name" type="button" :aria-pressed="metric===i" @click="metric=i">{{name}}</button></div>
    </header>
    <p v-if="error" role="alert" class="status">分时活跃暂时无法读取。 <button type="button" class="text-action" @click="$emit('retry')">重试</button></p>
    <p v-else-if="loading" role="status" class="status">正在读取分时活跃…</p>
    <template v-else>
      <div class="hour-map" role="group" tabindex="0" aria-label="每周七天、每天二十四小时的活跃分布。用方向键浏览。" @keydown="key" @focus="inspected=true" @blur="inspected=false" @pointerleave="inspected=false">
        <template v-for="(day,d) in weekdays" :key="day">
          <span>周{{day}}</span><i v-for="h in 24" :key="h" :title="value(d*24+h-1)"
            :class="{chosen:inspected&&current===d*24+h-1,unknown:grid[d*24+h-1][3]>0 && !grid[d*24+h-1][4+metric]}"
            :style="{'--level':Math.sqrt((grid[d*24+h-1][metric]||0)/peak)*100+'%'}" @pointerenter="select(d*24+h-1)" @click="select(d*24+h-1)"/>
        </template>
        <span/><span v-for="h in 24" :key="h">{{(h-1)%3?'':String(h-1).padStart(2,'0')}}</span>
      </div>
      <div class="calendar-scale"><span aria-live="polite">{{inspected ? value(current) : empty ? (unreadableCount ? '没有可读取的远程调用' : '暂无远程调用') : period+' · 北京时间 · 远程请求'}}</span>少 <i/> 多</div>
      <small v-if="unreadableCount" class="muted">{{unreadableCount}} 条记录未计入</small>
    </template>
  </article>
</template>
<style scoped>
.hour-map:focus-visible{outline:2px solid var(--accent);outline-offset:4px}
.hour-map i.chosen{transform:scale(1.06);outline:1px solid var(--accent)}
.hour-map i.unknown{background:repeating-linear-gradient(135deg,var(--bg-muted) 0 4px,var(--color-border) 4px 5px)}
.status{display:grid;place-content:center;text-align:center;min-height:160px;color:var(--text-2)}
</style>
