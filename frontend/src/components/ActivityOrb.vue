<script setup>
import {groupJobs,activeJob} from "../jobGroups.js";
import {stateNames} from "../api.js";
import OrbFace from "./OrbFace.vue";
import AppIcon from "./AppIcon.vue";
import {computed,ref,watch,nextTick} from "vue";
import HoverCard from "./HoverCard.vue";
const props=defineProps({canAssist:Boolean,submission:Object, recentImports:Array,jobs:Array,currentJob:Object,progress:Object,importing:Boolean});
const emit=defineEmits(["queue","assist","over"]);
const drag=ref(null);
let origin, suppress=false;
function start(event){
  if(!props.canAssist || event.button!==0 || !event.isPrimary || !event.target.closest(".utility-button")) return;
  suppress=false;
  origin={x:event.clientX,y:event.clientY,id:event.pointerId};
  event.target.closest(".utility-button").setPointerCapture(event.pointerId);
}
function move(event){
  if(origin?.id!==event.pointerId) return;
  const {clientX:x,clientY:y}=event;
  if(!drag.value && Math.hypot(x-origin.x,y-origin.y)<7)return;
  card.value.close();
  drag.value={x,y};
  emit("over",!!document.elementFromPoint(x,y)?.closest(".document-page"));
}
function finish(event){
  if(origin?.id!==event.pointerId)return;
  origin=null;
  if(!drag.value)return;
  suppress=true;
  drag.value=null;
  emit("over",false);
  if(event.type==="pointerup" && document.elementFromPoint(event.clientX,event.clientY)?.closest(".document-page"))emit("assist");
}
function guard(event){
  if(suppress && event.detail){event.stopPropagation(); suppress=false;}
}
watch(()=>props.canAssist,()=>{origin=null;drag.value=null;emit("over",false)});
const active=computed(()=>props.jobs.filter(job=>["queued","running"].includes(job.state)));
const chunks=job=>job.id===props.currentJob?.id?props.currentJob.progress??job.progress:job.progress;
const percent=computed(()=>props.progress?.total ? Math.floor(props.progress.completed*100/props.progress.total):null);

const card=ref(), finished=ref(false);
const rows=computed(()=>groupJobs(props.jobs.map(job=>({...job,progress:chunks(job)})))
  .filter(job=>finished.value!==activeJob(job)).slice(0,finished.value?12:undefined));
watch(()=>[props.submission?.start,props.progress?.name],async ([start,file],[last,prev])=>{
  if((start && last!==start)||(file && prev!==file)){
    finished.value=false;
    await nextTick();
    card.value?.show(true);
  }
});
</script>
<template>
  <Teleport to="body"><div v-if="drag" class="assistant-orb ghost-orb" :style="{transform:'translate('+drag.x+'px,'+drag.y+'px)'}"><OrbFace/></div></Teleport>
  <div class="orb-anchor" :data-draggable="canAssist" @pointerdown="start" @pointermove="move" @pointerup="finish" @pointercancel="finish" @lostpointercapture="finish" @click.capture="guard" :class="{working:importing||active.length||submission}">
    <HoverCard ref="card" center :label="'任务进度，'+active.length+' 项自动标注'">
      <template #trigger><OrbFace :state="importing||active.length||submission?'busy':jobs[0]?.state"/></template>
      <template #default="{close}">
        <div class="activity-list">
          <div class="switcher" v-slide><button v-for="mode in [false,true]" :aria-pressed="finished===mode" @click="finished=mode">{{mode?'已结束':'进行中'}}</button></div>
          <div class="activity-feed">
            <div v-if="!finished&&importing" class="activity-row">
              <i class="sheet-icon" :class="progress?.name?.split('.').pop().toLowerCase()"/><span>{{progress?.name||'准备导入'}}<small>{{progress?.total?progress.completed+' / '+progress.total+' 份':'正在读取文本'}}</small></span>
              <b class="import-ring" :style="{'--done':(percent||0)+'%'}">{{percent==null?'…':percent+'%'}}</b>
            </div>
            <div v-if="finished" v-for="file in recentImports" class="activity-row"><i class="sheet-icon" :class="file.split('.').pop().toLowerCase()"/><span>{{file}}</span>已导入</div>
            <div v-if="submission&&!finished" class="activity-row flowing" :style="{'--done': Math.floor(submission.count/submission.total*100)+'%'}">
              <AppIcon name="layers"/><span>提交标注任务<small>{{submission.count}} / {{submission.total}}</small></span><b>{{Math.floor(submission.count/submission.total*100)}}%</b>
            </div>
            <details v-for="job in rows" :key="job.id" class="orb-task" :data-state="job.state" :open="!finished">
              <summary><AppIcon name="jobs"/><strong>{{job.title}}</strong><b>{{finished ? stateNames[job.state] : job.percent+"%"}}</b></summary>
              <progress max="100" :value="job.percent"/>
              <div v-if="job.items.length===1" class="pipeline">
                <span v-for="(step,i) in ['已提交','排队','标注',finished ? stateNames[job.state] : '返回结果']" :class="{reached:i<=(finished?3:job.state==='running'?2:1)}">{{step}}</span>
              </div>
              <div v-for="item in job.items" :key="item.id" class="job-line">
                <i class="sheet-icon"/><span>{{item.title}}</span><small class="quiet-badge" :data-state="item.state">{{stateNames[item.state]}}</small>
              </div>
            </details>
            <div v-if="!rows.length&&(finished?!recentImports?.length:!importing&&!submission)" class="inbox-empty">
              <svg width="104" viewBox="0 0 120 98" aria-hidden="true"><circle cx="60" cy="50" r="46" fill="#eeebff"/><rect x="21" y="31" width="78" height="53" rx="10" fill="#9887f8"/><rect x="33" y="12" width="54" height="58" rx="6" fill="#d3caff"/><path d="M42 24h36M42 33h28M42 42h18" stroke="white" stroke-width="4"/><path d="M21 40l39 24 39-24v34q0 10-10 10H31q-10 0-10-10" fill="#b2a6ff"/><path d="M21 78l39-24 39 24q-2 6-10 6H31q-8 0-10-6" fill="#8273ef"/><circle cx="89" cy="25" r="10" fill="#ff8299"/></svg>
              {{finished?'暂无已结束任务':'暂无进行中的任务'}}
            </div>
          </div>
          <div class="orb-actions">
            <button class="btn btn-primary" @click="close();$emit('queue')">查看任务队列 →</button>
            <button v-if="canAssist" class="btn btn-primary open-assistant" @click="close();emit('assist')">打开对话助手</button>
          </div>
        </div>
      </template>
    </HoverCard>
  </div>
</template>
<style scoped>
.orb-actions{display:flex;justify-content:center;gap:10px;flex-wrap:wrap}
.orb-actions .btn.open-assistant{background:#106be4;color:#fff;border-color:#106be4;box-shadow:0 4px 12px #1267e62a}
.orb-actions .btn.open-assistant:hover{background:#075ac8}
@media(max-width:440px){.orb-actions .btn{padding-inline:10px;font-size:12px}}
</style>
