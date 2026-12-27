<script setup>
import {ref,computed,onBeforeUnmount,useId,nextTick} from "vue";
// Use the DayPicker date engine directly. No second renderer or React tree in the Vue workspace.
import {addToRange} from "../../node_modules/react-day-picker/dist/esm/utils/addToRange.js";
import {rangeIncludesDate} from "../../node_modules/react-day-picker/dist/esm/utils/rangeIncludesDate.js";
import {anchorPanel} from "../floating.js";
const props=defineProps({start:String,end:String});
const emit=defineEmits(["choose"]);
const id=useId(), panel=ref(), trigger=ref(), month=ref(new Date()), range=ref({});
const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
const cursor=ref(today());
async function focusDay(day) {
  cursor.value=iso(day);
  month.value=day;
  await nextTick();
  panel.value?.querySelector('[tabindex="0"]')?.focus({preventScroll:true});
}
function navigate(event,day){
  const step={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key];
  if(!step)return;
  event.preventDefault();
  focusDay(new Date(day.getFullYear(),day.getMonth(),day.getDate()+step));
}
let release;
const days=computed(()=>{
  const y=month.value.getFullYear(),m=month.value.getMonth();
  const first=(new Date(y,m,1).getDay()+6)%7;
  return Array.from({length:42},(_,i)=>new Date(y,m,1-first+i));
});
const move=n=>{month.value=new Date(month.value.getFullYear(),month.value.getMonth()+n,1);cursor.value=iso(month.value);};
function opened(event){
  release?.();
  if(event.newState!=="open")return;
  const from=props.start?new Date(props.start+"T12:00"):undefined;
  focusDay(from||new Date(today()+"T12:00"));
  range.value={from,to:props.end?new Date(props.end+"T12:00"):undefined};
  release=anchorPanel(trigger.value,panel.value);
}
onBeforeUnmount(()=>release?.());
function pick(d){
  cursor.value=iso(d);
  const old=range.value;
  range.value=old.from&&!old.to ? addToRange(d,old,0,0,true) : {from:d};
}
function commit(clear){
  const {from,to}=range.value;
  emit("choose",clear?"":iso(from),clear?"":iso(to||from));
  panel.value.hidePopover();
  trigger.value.focus();
}
</script>
<template>
  <button ref="trigger" class="calendar-button" :popovertarget="id" aria-label="选择日期范围">
    <svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.7"><rect x="3" y="5" width="18" height="16" rx="4"/><path d="M3 10h18M8 3v5m8-5v5"/></svg>
    {{start?start+(end!==start?' — '+end:''):'选择日期范围'}}
  </button>
  <div ref="panel" :id="id" popover class="calendar-panel" @toggle="opened" role="dialog" aria-label="自定义日期">
    <header><button @click="move(-1)" aria-label="上个月">‹</button>
      <b aria-live="polite">{{month.getFullYear()}} 年 {{month.getMonth()+1}} 月</b>
      <button @click="move(1)" aria-label="下个月">›</button></header>
    <div class="days">
      <small v-for="day in '一二三四五六日'" :key="day">{{day}}</small>
      <button v-for="day in days" :key="iso(day)" :aria-label="iso(day)" @click="pick(day)" @keydown="navigate($event,day)" :tabindex="cursor===iso(day)?0:-1" :aria-current="iso(day)===today()?'date':undefined"
        :aria-pressed="!!range.from && rangeIncludesDate(range,day)"
        :class="{outside:day.getMonth()!==month.getMonth(),edge:[range.from,range.to].some(d=>d&&iso(day)===iso(d))}">
        {{day.getDate()}}
      </button>
    </div>
    <div class="range-label" aria-live="polite">{{range.from?iso(range.from)+(range.to?' — '+iso(range.to):' · 选择结束日期'):'请选择起始日期'}}</div>
    <footer><button @click="commit(true)">清除</button>
      <button :disabled="!range.from" class="apply" @click="commit(false)">{{range.from&&!range.to?'仅这一天':'应用'}}</button>
    </footer>
  </div>
</template>
<style scoped>
.calendar-button,.calendar-panel{background:var(--raised);color:var(--text);border:1px solid var(--line)}
.calendar-button{display:flex;align-items:center;gap:9px;padding:8px 14px;border-radius:99px;font-size:13px;font-variant-numeric:tabular-nums}
.calendar-panel{position:fixed;inset:auto;margin:0;border-radius:19px;width:min(326px,100vw - 20px);max-height:min(var(--available,100dvh),100dvh - 20px);padding:14px;box-shadow:0 12px 44px #17244b20;overflow:auto;font-size:14px}
.days{display:grid;grid-template-columns:repeat(7,1fr);text-align:center;row-gap:3px;margin:8px 0 14px}
small,.outside{color:var(--text-2)}
.calendar-panel button{border:0;padding:0;min-width:32px;height:35px;background:none;border-radius:10px;color:inherit}
header,footer{display:flex;align-items:center;justify-content:space-between}
header button{font-size:23px}
.calendar-panel button:is(:hover,[aria-pressed=true]){background:var(--accent-soft);color:var(--accent)}
.calendar-panel button:is(.edge,.apply){color:white;background:var(--accent)}
.calendar-panel footer button{padding-inline:16px}
.outside{opacity:.65}
.range-label{color:var(--text-2);font-size:13px;margin-block:10px;font-variant-numeric:tabular-nums}
.days button[aria-current]{text-decoration:underline;text-underline-offset:4px;font-weight:700}
.days button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
</style>
