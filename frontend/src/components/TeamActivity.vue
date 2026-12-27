<script setup>
import {useWorkspaceTable} from "../workspaceTable.js";
import SortHeader from "./SortHeader.vue";
import {handoff as states} from "../assignment.js";
import { onMounted, ref } from "vue";
import { request } from "../api.js";
import { avatars } from "../avatars.js";
import AppIcon from "./AppIcon.vue";
defineEmits(["open","team"]);
const actions = {assigned:"派发", submitted:"提交", returned:"退回", accepted:"通过"};
const events = ref([]), error = ref(""), loading = ref(false);
const {rows,columns,order,query}=useWorkspaceTable(events,{username:"成员",createdAt:"时间",title:"任务",toState:"操作后"},"createdAt",row=>actions[row.toState]+" "+states[row.toState]);
const time = new Intl.DateTimeFormat("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
async function load() {
  loading.value=true;
  error.value="";
  try {
    const rows=await request("/activity");
    if(!Array.isArray(rows))throw new Error("团队动态暂时不可用。");
    events.value=rows;
  }
  catch (failure) { error.value=failure.message; }
  finally { loading.value=false; }
}
onMounted(load);
</script>
<template>
  <article class="dashboard-panel dashboard-recent">
    <div class="panel-heading">
      <h2>团队动态</h2>
      <input class="activity-filter" v-if="events.length" type="search" v-model="query" aria-label="筛选团队动态" placeholder="成员、文本或操作"/>
      <button class="dashboard-link" @click="$emit('team')">任务管理 <AppIcon name="arrow"/></button>
    </div>
    <div v-if="error" role="alert">{{error}} <button class="text-action" @click="load">重试</button></div>
    <div v-else-if="events.length" class="dashboard-table-wrap activity-list">
      <table>
        <thead><tr><SortHeader :columns="columns" :order="order"/></tr></thead>
        <tbody><tr v-if="!rows.length"><td colspan="4">没有匹配的动态 <button class="text-action" @click="query=''">清除筛选</button></td></tr><tr v-for="event in rows" :key="event.id">
          <td><span class="actor" :title="event.username"><img :src="avatars[event.avatar??0]" alt=""><span>{{event.username}}</span></span></td>
          <td><time :datetime="event.createdAt">{{time.format(new Date(event.createdAt))}}</time></td>
          <td><button class="document-link" :title="event.title" @click="$emit('open',event.documentId)">{{actions[event.toState]}} · {{event.title}}</button><time class="compact-time" :datetime="event.createdAt">{{time.format(new Date(event.createdAt))}}</time></td>
          <td><span :data-state="event.toState">{{states[event.toState]}}</span></td>
        </tr></tbody>
      </table>
    </div>
    <p v-else class="dashboard-empty">{{loading?'正在读取动态…':'暂无派发、提交或验收记录'}}</p>
  </article>
</template>
