<script setup>
import { ref, watch } from "vue";
import { request, stateNames, taskNames } from "../api.js";
import { isLocalNoEvidence, isNarrativeAbstention } from "../annotationPresentation.js";
import HoverCard from "./HoverCard.vue";
const props=defineProps({job:Object});
const stages=ref([]), error=ref(false);
let pending=false;
async function readLayers(){
  if(pending || stages.value.length)return;
  pending=true; error.value=false;
  const id=props.job.id;
  try{
    const detail=await request("/jobs/"+id);
    if(props.job.id===id) stages.value=Object.keys(taskNames).map(key=>({
      name:taskNames[key], noEvidence:isLocalNoEvidence(detail.response?.layers?.[key]),
      narrative:isNarrativeAbstention(key,detail.response?.layers?.[key]),
      state:detail.response?.layers?.[key]?.status||"notRequested"
    }));
  }catch{ error.value=true; }
  finally{pending=false}
}
watch(()=>props.job.id,()=>stages.value=[]);
</script>
<template>
  <HoverCard v-if="job.state==='partialFailure' || (job.state==='failed' && job.provider==='local')"
    center :label="job.state==='failed'?'未通过，查看各层原因':'部分失败'" @opened="readLayers">
    <template #trigger><span class="quiet-badge" :data-state="job.state">{{ job.state==='failed'?'未通过':'部分失败' }}</span></template>
    <section class="layer-report">
      <strong>{{job.title}}</strong>
      <button v-if="error" @click="readLayers">读取失败，重试</button>
      <Skeleton v-else-if="!stages.length" layout="stages"/>
      <div v-for="stage in stages" :data-stage="stage.state">
        <i>{{stage.noEvidence?'–':stage.state==='success'?'✓':stage.state==='failed'?'×':'–'}}</i>{{stage.name}}
        <small>{{stage.narrative ? '虚构叙述' : stage.noEvidence ? '证据不足' : (stateNames[stage.state] || '未执行')}}</small>
      </div>
    </section>
  </HoverCard>
  <span v-else class="quiet-badge" :data-state="job.state">{{stateNames[job.state]}}</span>
</template>
