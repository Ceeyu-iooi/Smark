<script setup>
import {computed} from "vue";
import AnimatedNumber from "./AnimatedNumber.vue";
import {completionPercent} from "../teamProgress.js";
const props=defineProps({summary:Object,failed:Boolean});
defineEmits(["retry"]);
const metrics={assigned:"已分配",unassigned:"待分配",total:"文本总数",members:"团队成员数"};
const percent=computed(()=>completionPercent(props.summary));
</script>
<template>
  <div class="team-counts team-summary" aria-label="团队进度统计">
    <article v-for="(label,key) in metrics" :key="key" :data-metric="key">
      <div class="team-metric"><p>{{label}}</p><strong><AnimatedNumber v-if="summary" :value="summary[key]"/><template v-else>—</template></strong></div>
      <div v-if="key==='assigned'" class="team-completion" role="img" :aria-label="summary ? '已完成 '+summary.completed+' / 已分配 '+summary.assigned : '完成率暂不可用'" :title="summary ? '验收通过 '+summary.completed+' / 已分配 '+summary.assigned : undefined">
        <svg viewBox="0 0 40 40" aria-hidden="true"><circle class="ring-track" cx="20" cy="20" r="16"/><circle v-if="percent>0" class="ring-value" cx="20" cy="20" r="16" pathLength="100" :stroke-dasharray="percent+' 100'"/></svg>
        <b>{{percent===null?'—':percent+'%'}}</b><small>已完成</small>
      </div>
    </article>
    <p v-if="summary?.unresolved" class="summary-failed">有 {{ summary.unresolved }} 份历史标注无法确认标注员，未计入待分配。</p>
    <p v-if="failed" role="status" class="summary-failed">团队统计暂不可用 <button type="button" class="text-action" @click="$emit('retry')">重试</button></p>
  </div>
</template>
