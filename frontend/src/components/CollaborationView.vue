<script setup>
import AppIcon from "./AppIcon.vue";
import TeamSummary from "./TeamSummary.vue";
import {adminFirst, readTeamSummary} from "../teamProgress.js";
import {useWorkspaceTable} from "../workspaceTable.js";
import SortHeader from "./SortHeader.vue";

import MemberCreateDialog from "./MemberCreateDialog.vue";
import {handoff as states, taskScope, canSubmit, annotationLabels, annotationState, matchesStatus, submitTicket, validTickets} from "../assignment.js";
import ToastStack from "./ToastStack.vue";
import { computed, onMounted, onBeforeUnmount, reactive, ref, watch } from "vue";
import { request, send } from "../api.js";
import { sessionUser } from "../session.js";
import { avatarSrc } from "../avatars.js";
const props=defineProps({ manage:Boolean });
const summary=ref(null), summaryError=ref(false), memberSortChanged=ref(false);
const memberDialog=ref(null), submission=ref([]);
const draft=ref(null), expanded=ref("");
function toggleDetails(task) {
  expanded.value=expanded.value===task.id?"":task.id;
  reviewing.value="";
  selected.value=null;
}
const scope=ref("mine"), status=ref(""), search=ref(""), reviewing=ref("");
const visibleTasks=computed(()=>orderedTasks.value.filter(task=>{
  const id=sessionUser.value.id;
  return taskScope(task,scope.value,id) && matchesStatus(task, status.value) &&
    [task.title,task.assigneeName,task.reviewerName].some(value=>String(value??"").toLowerCase().includes(search.value.trim().toLowerCase()));
}));
const todo=computed(()=>assignments.value.filter(task=>taskScope(task,"todo",sessionUser.value.id)).length);
const ready=computed(()=>visibleTasks.value.filter(canSubmit));
const visibleSelection=computed(()=>validTickets(submission.value,visibleTasks.value));
const chosenIds=computed(()=>new Set(visibleSelection.value.map(ticket=>ticket.id)));
const allChosen=computed(()=>ready.value.length>0 && ready.value.slice(0,100).every(task=>chosenIds.value.has(task.id)));
watch([scope,status,search],()=>{submission.value=[];expanded.value="";selected.value=null;reviewing.value="";});
function chooseTask(task,checked) {
  const selected=visibleSelection.value.filter(ticket=>ticket.id!==task.id);
  submission.value=checked&&canSubmit(task)&&selected.length<100?[...selected,submitTicket(task)]:selected;
}
function chooseVisible(checked) { submission.value=checked?ready.value.slice(0,100).map(submitTicket):[]; }
async function submitSelected() {
  const tasks=visibleSelection.value.slice();
  if (!tasks.length) return;
  await act(async()=>{await send("/assignments/submit-batch",{tasks});submission.value=[];}, "已提交 "+tasks.length+" 份文本验收");
}
async function memberCreated() { await load(); if(!error.value)notice.value="成员已创建"; }
const avatarsById=computed(()=>new Map(users.value.map(user=>[user.id,avatarSrc(user)])));
const avatar=id=>avatarsById.value.get(id)??avatarSrc(null);
function updateMember(remove=false){
  const target=draft.value;
  if(remove && !confirm('删除账号 '+target.username+'？该账号将无法登录，任务历史保留。')) return;
  return act(async()=>{
    await send('/users/'+target.id,remove?{remove:true}:target);
    draft.value=null;
  },remove?'已删除账号':'已保存，成员需重新登录');
}
const emit = defineEmits(["open-document", "open-snapshot", "manage-documents", "open-queue"]);
const assignments = ref([]), users = ref([]), error = ref(""), notice = ref(""), loading = ref(true), busy = ref(false), events = ref([]), eventsError = ref(""), eventsLoading = ref(false), selected = ref(null);
const sortedInput=computed(()=>assignments.value.map(task=>({...task,statusKey:annotationState(task)+"-"+task.state})));
const {rows:orderedTasks,columns,order:columnOrder}=useWorkspaceTable(sortedInput,{title:"文本",updatedAt:"更新",assigneeName:"标注员",reviewerName:"验收员",statusKey:"状态"},"updatedAt");
const memberData = computed(() => {
  const byUser = new Map(users.value.map(user => [user.id,{...user,tasks:[]}]));
  for (const task of orderedTasks.value) {
    byUser.get(task.assigneeId)?.tasks.push(task);
    if (task.reviewerId !== task.assigneeId) byUser.get(task.reviewerId)?.tasks.push(task);
  }
  return [...byUser.values()].map(user => {
    const total = user.tasks.length;
    const done = user.tasks.filter(task => task.state === "accepted").length;
    return {...user,total,done,left:total-done,percent:total ? Math.round(done/total*100) : 0};
  });
});
const {rows:sortedMembers,columns:memberColumns,order:memberOrder}=useWorkspaceTable(memberData,
  {username:"成员",total:"参与",done:"已通过",left:"剩余",percent:"验收进度"},"left");
const members=computed(()=>memberSortChanged.value ? sortedMembers.value : adminFirst(sortedMembers.value));
function sortMembers(column) { memberSortChanged.value=true; column.toggleSorting(); }
const snapshotNames={unsaved:"未保存",saved:"已有快照",same:"与提交版一致",changed:"与提交版不同"};
function responsibleName(task) {
  return task.responsibleId===task.reviewerId ? task.reviewerName : task.assigneeName;
}
const notes = reactive({});
const admin = computed(() => sessionUser.value?.role === "admin");
const roles = { admin: "管理员", member:"普通成员" };
let loadSequence=0,initial=true;
async function loadSummary(generation) {
  if (props.manage) return;
  try {
    const data=readTeamSummary(await request("/assignments/summary"));
    if(generation===loadSequence){summary.value=data; summaryError.value=false;}
  } catch {
    if(generation===loadSequence){summary.value=null; summaryError.value=true;}
  }
}
async function load() {
  const generation=++loadSequence;
  loading.value = true;
  void loadSummary(generation);
  try {
    const [tasks, members] = await Promise.all([request("/assignments"), request(admin.value ? "/users" : "/team")]);
    if(generation!==loadSequence)return;
    if(initial)scope.value=!admin.value||tasks.some(t=>taskScope(t,"todo",sessionUser.value.id))?"todo":"team";
    initial=false;
    const versions=new Map(tasks.map(row=>[row.id,row.rowVersion]));
    for(const task of assignments.value){
      if(versions.get(task.id)===task.rowVersion)continue;
      if(selected.value?.id===task.id)selected.value=null;
      delete notes[task.id];
      if(reviewing.value===task.id)reviewing.value="";
    }
    submission.value=validTickets(submission.value,tasks);
    assignments.value = tasks;
    if(!versions.has(expanded.value))expanded.value="";
    users.value = members; error.value = "";
  } catch (failure) { if(generation===loadSequence)error.value = failure.message; }
  finally { if(generation===loadSequence)loading.value = false; }
}
async function act(operation, success) {
  if (busy.value || loading.value) return; busy.value = true; error.value = ""; notice.value = "";
  try { await operation(); await load(); if(!error.value)notice.value = success; }
  catch (failure) {
    if(failure.status===409){reviewing.value=""; await load();}
    error.value = failure.message;
  }
  finally { busy.value = false; }
}
async function transition(task, action) {
  await act(() => send(`/assignments/${task.id}/transition`, { action, expectedSnapshotId:task.currentSnapshotId, rowVersion: task.rowVersion, note: action==="submit"?"":notes[task.id] || "" }), action === "submit" ? "已提交验收" : action === "accept" ? "验收已通过" : "已退回修改");
}
async function history(task) {
  if (busy.value) return;
  selected.value = task;
  events.value = [];
  eventsError.value = "";
  eventsLoading.value = true;
  try {
    const rows=await request(`/assignments/${task.id}/events`);
    if(selected.value?.id===task.id)events.value=rows;
  } catch (failure) {
    eventsError.value = failure.message || "流转记录加载失败，请重试。";
  } finally {
    eventsLoading.value = false;
  }
}
function resume() {
  if(!busy.value && !loading.value && !draft.value)load();
}
onMounted(()=>{load();window.addEventListener("focus",resume);});
onBeforeUnmount(()=>{loadSequence++;window.removeEventListener("focus",resume);});
watch(()=>props.manage,()=>load());
</script>
<template>
  <section class="collaboration-view">
    <header class="section-header"><div><h1>{{manage?'用户管理':'团队进度'}}</h1><p v-if="manage">{{ sessionUser.username }} · {{ roles[sessionUser.role] }}</p></div>
      <div class="d-flex flex-wrap gap-2 align-items-center">
        <button v-if="admin && sessionUser.authEnabled" class="btn btn-primary" :disabled="busy||loading" @click="emit('manage-documents')">分配文本</button>
        <button v-if="manage && admin && sessionUser.authEnabled" class="btn btn-outline-secondary" aria-haspopup="dialog" :disabled="busy||loading" @click="memberDialog.open()">添加成员</button>
        <button class="btn btn-outline-secondary" @click="emit('open-queue')">自动标注队列</button>
        <button class="btn btn-outline-secondary" :disabled="loading || busy" @click="load">刷新</button>
      </div>
    </header>
    <p v-if="error" role="alert" class="feedback error-feedback">{{ error }}</p>
    <ToastStack publisher-only :notice="notice" @received="notice=''"/>
    <Skeleton v-if="loading && !users.length && !assignments.length" layout="team"/>
    <template v-else>
    <MemberCreateDialog v-if="manage && admin && sessionUser.authEnabled" ref="memberDialog" @created="memberCreated"/>
    <p v-if="!sessionUser.authEnabled">本机单人模式下无法派发任务。</p>
    <section v-if="manage && admin" class="member-table">
      <div class="person-row" v-for="u in users" :key="u.id">
        <img class="member-avatar" :src="avatarSrc(u)" alt=""><strong>{{u.username}}</strong><span>{{roles[u.role]}}</span>
        <button v-if="u.id!==sessionUser.id" class="btn btn-outline-secondary" @click="draft={id:u.id,username:u.username,role:u.role,password:''}">编辑账号</button>
        <form v-if="draft?.id===u.id" class="member-edit-form" @submit.prevent="updateMember()">
          <label>账号<input class="form-control" required v-model="draft.username"></label>
          <label>角色<select v-model="draft.role" class="form-select"><option value="admin">管理员</option><option value="member">普通成员</option></select></label>
          <label>重置密码<input type="password" class="form-control" autocomplete="new-password" minlength="12" placeholder="留空保留原密码" v-model="draft.password"></label>
          <div class="member-edit-actions"><button :disabled="busy" class="btn btn-primary">保存</button><button type="button" @click="draft=null" class="text-action">取消</button>
          <button type="button" :disabled="busy" @click="updateMember(true)" class="text-danger text-action">删除账号</button></div>
        </form>
      </div>
    </section>
    <template v-else>
    <TeamSummary :summary="summary" :failed="summaryError" @retry="load"/>

    <section v-if="users.length" class="member-table member-progress" aria-labelledby="member-progress-title">
      <h2 id="member-progress-title">成员进度 · {{users.length}} 人</h2>
      <div class="member-progress-scroll" tabindex="0" role="region" aria-labelledby="member-progress-title">
      <div class="member-columns member-progress-head">
        <button v-for="column in memberColumns" :key="column.id" @click="sortMembers(column)">
          {{column.columnDef.header}} {{memberOrder(column)==="ascending"?"↑":memberOrder(column)==="descending"?"↓":"↕"}}
        </button>
      </div>
      <details v-for="member in members" :key="member.id">
        <summary class="member-columns">
          <span class="member-identity"><img class="member-avatar" :src="avatarSrc(member)" alt=""/>
            <b class="member-name" :title="member.username">{{member.username}}</b>
            <em v-if="member.role==='admin'" class="member-label member-admin">管理员</em>
            <em v-if="member.id===sessionUser.id" class="member-label member-self">我</em>
          </span>
          <span>{{member.total}}</span><span>{{member.done}}</span><span>{{member.left}}</span>
          <span><progress :max="100" :value="member.percent"></progress>{{member.total ? member.percent+'%' : '—'}}</span>
        </summary>
        <p v-if="!member.total">还没有分配任务</p>
        <div v-if="member.total" class="member-detail-list">
          <button class="member-task" v-for="task in member.tasks" :key="task.id" @click="emit('open-document',task.documentId)">
            <span class="member-doc"><i class="sheet-icon" aria-hidden="true"></i><span>{{task.title}}</span></span>
            <span class="member-role">{{task.assigneeId===member.id?'标注员':'验收员'}}</span>
            <span :data-state="task.state==='assigned'?annotationState(task):task.state">{{task.state==='assigned'?annotationLabels[annotationState(task)]:states[task.state]}}</span>
          </button>
        </div>
      </details>
      </div>
    </section>

    <div class="task-filter">
      <h2>协作任务 · {{visibleTasks.length}}</h2>
      <div class="flow-tabs">
        <button v-for="(label,key) in {todo:'待我处理 · '+todo,mine:'我参与的',team:'全团队'}" :key="key"
          :aria-pressed="scope===key" @click="scope=key;status=''">{{label}}</button>
      </div>
      <select class="form-select w-auto" aria-label="任务状态" v-model="status">
        <option value="">全部状态</option>
        <optgroup label="标注状态"><option v-for="(name,key) in annotationLabels" :key="key" :value="key">{{name}}</option></optgroup>
        <optgroup label="验收进度"><option v-for="(name,key) in states" :key="key" :value="key">{{key==="assigned"?"尚未提交":name}}</option></optgroup>
      </select>
      <input class="form-control" v-model="search" type="search" aria-label="查找任务" placeholder="文本标题或成员名">
    </div>
    <div v-if="scope==='todo' && ready.length" class="submission-bar">
      <label><input type="checkbox" :checked="allChosen" :indeterminate="chosenIds.size>0 && !allChosen"
        :disabled="busy||loading" @change="chooseVisible($event.target.checked)">选择可提交文本{{ready.length>100?'（前100份）':''}}</label>
      <button class="btn btn-primary" :disabled="busy||loading||!chosenIds.size" @click="submitSelected">批量提交{{chosenIds.size?' · '+chosenIds.size:''}}</button>
    </div>
    <p v-if="!visibleTasks.length" class="dashboard-empty">当前范围没有任务</p>
    <div v-else class="table-responsive task-scroll" :inert="busy||loading" :aria-busy="busy||loading"><table class="table align-middle collaboration-table"><thead><tr><SortHeader :columns="columns" :order="columnOrder"/></tr></thead><tbody>
      <template v-for="task in visibleTasks" :key="task.id">
      <tr :class="{'is-row-selected':chosenIds.has(task.id)||expanded===task.id}"><td><label v-if="scope==='todo' && canSubmit(task)" class="task-check"><input type="checkbox" :aria-label="'选择提交：'+task.title" :checked="chosenIds.has(task.id)" :disabled="!chosenIds.has(task.id)&&chosenIds.size>=100" @change="chooseTask(task,$event.target.checked)"></label><button class="text-action task-document-link" :title="task.title" @click="emit('open-document', task.documentId)"><i class="sheet-icon" aria-hidden="true"></i><span>{{ task.title }}</span></button>
        </td><td>{{new Date(task.updatedAt).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}}</td>
        <td><span class="actor" :class="{participant:task.participation==='assignee'}" :title="task.assigneeName"><img :src="avatar(task.assigneeId)" alt="">{{ task.assigneeName }}</span></td>
        <td><span class="actor" :class="{participant:task.participation==='reviewer'}" :title="task.reviewerName"><img v-if="task.reviewerId" :src="avatar(task.reviewerId)" alt="">{{ task.reviewerName }}</span></td>
        <td>
          <button class="task-state-toggle" :aria-expanded="expanded===task.id" :aria-label="'任务详情：'+task.title+'，已分配，'+annotationLabels[annotationState(task)]+(task.state==='assigned'?'':'，'+states[task.state])" @click="toggleDetails(task)">
            <span data-state="assigned">已分配</span>
            <span :data-state="annotationState(task)">{{annotationLabels[annotationState(task)]}}</span>
            <AppIcon name="down" :size="15"/>
          </button>
        </td>
      </tr>
      <tr v-if="expanded===task.id" class="task-expanded"><td colspan="5">
        <div class="task-actions task-row-actions">
        <span v-if="task.state!=='assigned'" :data-state="task.state">{{states[task.state]}}</span>
        <span v-if="task.archived">已归档</span>
        <span v-if="task.snapshotId">{{snapshotNames[task.snapshotState]}}</span>
        <p v-if="task.reviewNote" class="task-review-note">{{ task.reviewNote }}</p>
        <button v-if="task.nextAction==='submit'" class="btn btn-primary" :disabled="busy||!task.currentSnapshotId" @click="transition(task,'submit')">{{task.currentSnapshotId?'提交验收':'请先保存标注'}}</button>
        <button v-if="task.nextAction==='restore'" class="btn btn-primary" @click="emit('open-document',task.documentId)">去恢复</button>
        <button v-if="task.nextAction==='annotate'" class="btn btn-primary" @click="emit('open-document',task.documentId)">去标注</button>
        <small v-if="task.nextAction==='wait'">等待 {{responsibleName(task)}}</small>
        <button v-if="task.snapshotId" class="text-action" @click="emit('open-snapshot', task.documentId, task.snapshotId)">提交版</button>
        <template v-if="task.nextAction==='review'">
          <button class="btn btn-outline-secondary" :aria-expanded="reviewing===task.id" @click="reviewing=reviewing===task.id?'':task.id">验收</button>
          <div v-if="reviewing===task.id" class="review-editor">
          <label class="review-note-field">验收意见<input v-model="notes[task.id]" maxlength="1000" class="form-control" /></label>
          <button class="btn btn-primary" :disabled="busy" @click="transition(task,'accept')">通过</button><button class="btn btn-outline-secondary" :disabled="busy || !notes[task.id]?.trim()" @click="transition(task,'return')">退回</button></div>
        </template>
        <button class="text-action" :disabled="busy || eventsLoading" @click="history(task)">记录</button>
      </div>
    <section v-if="selected?.id===task.id" class="task-history">
      <h2>{{ selected.title }} · 流转记录</h2>
      <button class="text-action" @click="selected = null">关闭记录</button>
      <p v-if="eventsLoading" role="status">正在载入流转记录…</p>
      <div v-else-if="eventsError" role="alert" class="feedback error-feedback">{{ eventsError }} <button type="button" class="text-action" @click="history(selected)">重试</button></div>
      <p v-else-if="!events.length">暂无流转记录</p>
      <ol v-else><li v-for="event in events" :key="event.id">{{ event.username }} · {{ states[event.toState] }} · {{ new Date(event.createdAt).toLocaleString() }}<p v-if="event.note">{{ event.note }}</p></li></ol>
    </section>
      </td></tr>
      </template>
    </tbody></table></div>
  </template></template></section>
</template>
