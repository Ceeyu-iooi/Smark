<script setup>
import { onMounted,onBeforeUnmount,ref } from 'vue';
import ActivityHours from './ActivityHours.vue';
import {request} from '../api.js';
const hours=ref([]),loading=ref(true),error=ref(''),unreadable=ref(0);
let pending;
async function load(){
  pending?.abort();
  const controller=new AbortController();
  pending=controller;
  loading.value=true;error.value='';
  try {
    const data=await request('/activity/hours',{signal:controller.signal});
    if(!Array.isArray(data.hours)||data.hours.length!==168)throw new Error('invalid series');
    if(!controller.signal.aborted){hours.value=data.hours;unreadable.value=data.unreadableCount||0}
  } catch (cause) { if(!controller.signal.aborted) error.value='unavailable' }
  finally {if(!controller.signal.aborted)loading.value=false}
}
onMounted(load);onBeforeUnmount(()=>pending?.abort());
</script>
<template><ActivityHours class="dashboard-panel dashboard-distribution dashboard-hours" :hours="hours" :loading="loading" :error="error" :unreadable-count="unreadable" @retry="load"/></template>
<style scoped>
.dashboard-hours{min-width:0;margin:0}
.dashboard-hours :deep(.hour-map){height:var(--overview-plot-height,clamp(190px,19vw,285px));grid-template-rows:repeat(7,1fr) 18px;margin:20px 0 8px}
.dashboard-hours :deep(.hour-map i){height:100%}
</style>
