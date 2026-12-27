<script setup>
import AnimatedNumber from "./AnimatedNumber.vue";
import {useWorkspaceTable} from "../workspaceTable.js";
import SortHeader from "./SortHeader.vue";

import {handoff as states, myTurn, taskScope} from "../assignment.js";
import ToastStack from "./ToastStack.vue";
import { computed, onMounted, onBeforeUnmount, reactive, ref, watch } from "vue";
import { request, send } from "../api.js";
import { sessionUser } from "../session.js";
import { avatars } from "../avatars.js";
defineProps({ manage:Boolean });
const draft=ref(null), picked=ref([]), limit=ref(25);
const scope=ref("mine"), status=ref(""), search=ref(""), reviewing=ref("");
const visibleTasks=computed(()=>orderedTasks.value.filter(task=>{
  const id=sessionUser.value.id;
  return taskScope(task,scope.value,id) && (!status.value||task.state===status.value) &&
    [task.title,task.assigneeName,task.reviewerName].some(value=>value.toLowerCase().includes(search.value.trim().toLowerCase()));
}));
const todo=computed(()=>assignments.value.filter(myTurn).length);
const avatarsById=computed(()=>new Map(users.value.map(user=>[user.id,avatars[user.avatar??0]])));
const avatar=id=>avatarsById.value.get(id)??avatars[0];
function updateMember(remove=false){
  const target=draft.value;
  if(remove && !confirm('删除账号 '+target.username+'？该账号将无法登录，任务历史保留。')) return;
  return act(async()=>{
    await send('/users/'+target.id,remove?{remove:true}:target);
    draft.value=null;
  },remove?'已删除账号':'已保存，成员需重新登录');
}
const catalogue = ref([]), titleQuery = ref(""), catalogueLoading = ref(false);
const emit = defineEmits(["open-document", "open-snapshot", "manage-documents", "open-queue"]);
const assignments = ref([]), users = ref([]), error = ref(""), notice = ref(""), loading = ref(true), busy = ref(false), events = ref([]), eventsError = ref(""), eventsLoading = ref(false), selected = ref(null);
const {rows:orderedTasks,columns,order:columnOrder}=useWorkspaceTable(assignments,{title:"文本",updatedAt:"更新",assigneeName:"标注员",reviewerName:"验收员",state:"状态"},"updatedAt");
const memberData = computed(() => {
  const byUser = new Map(users.value.map(user => [user.id,{...user,tasks:[]}]));
  for (const task of orderedTasks.value) {
    byUser.get(task.assigneeId)?.tasks.push(task);
    byUser.get(task.reviewerId)?.tasks.push(task);
  }
  return [...byUser.values()].map(user => {
    const total = user.tasks.length;
    const done = user.tasks.filter(task => task.state === "accepted").length;
    return {...user,total,done,left:total-done,percent:total ? Math.round(done/total*100) : 0};
  });
});
const {rows:members,columns:memberColumns,order:memberOrder}=useWorkspaceTable(memberData,
  {username:"成员",total:"参与",done:"已通过",left:"剩余",percent:"验收进度"},"left");
const snapshotNames={unsaved:"未保存",saved:"已有快照",same:"与提交版一致",changed:"与提交版不同"};
function responsibleName(task) {
  return task.responsibleId===task.reviewerId ? task.reviewerName : task.assigneeName;
}
const account = reactive({ username: "", password: "", role: "member" });
const allocation = reactive({ documentId: "", assigneeId: "", reviewerId: "" });
const notes = reactive({});
const management = ref('');
let searchSeq = 0;
const admin = computed(() => sessionUser.value?.role === "admin");
const availableDocuments = computed(() => {
  const taken = new Set(assignments.value.map(task => task.documentId));
  const keyword = titleQuery.value.trim().toLowerCase();
  return catalogue.value.filter(row => !taken.has(row.id) &&
    (!keyword || [row.title, row.id].join(" ").toLowerCase().includes(keyword)));
});
async function loadCatalogue() {
  const current = ++searchSeq;
  catalogueLoading.value = true;
  try {
    // The lightweight catalogue contains IDs. Full-text search would drop ID-only matches.
    const rows = await request("/documents?selection=true");
    if (current === searchSeq) catalogue.value = rows;
  } catch (failure) {
    if (current === searchSeq) error.value = failure.message;
  } finally {
    if (current === searchSeq) catalogueLoading.value = false;
  }
}
watch(titleQuery,()=>{ picked.value=[]; limit.value=25; });
async function toggleAllocation() {
  if (busy.value) return;
  if (management.value === "assign") { management.value = ""; return; }
  busy.value = true;
  error.value = "";
  try {
    await loadCatalogue();
    if (!error.value) management.value = "assign";
  } finally { busy.value = false; }
}
const roles = { admin: "管理员", member:"普通成员" };
let loadSequence=0,initial=true;
async function load() {
  const generation=++loadSequence;
  loading.value = true;
  try {
    const [tasks, members] = await Promise.all([request("/assignments"), request(admin.value ? "/users" : "/team")]);
    if(generation!==loadSequence)return;
    if(initial)scope.value=tasks.some(myTurn)?"todo":tasks.some(row=>row.participation!=="observer")?"mine":"team";
    initial=false;
    const versions=new Map(tasks.map(row=>[row.id,row.rowVersion]));
    for(const task of assignments.value){
      if(versions.get(task.id)===task.rowVersion)continue;
      delete notes[task.id];
      if(reviewing.value===task.id)reviewing.value="";
    }
    assignments.value = tasks;
    const taken=new Set(tasks.map(row=>row.documentId));
    picked.value=picked.value.filter(id=>!taken.has(id));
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
async function createAccount() {
  const trimmedUsername = account.username.trim();
  if (trimmedUsername.length < 3 || trimmedUsername.length > 64) {
    error.value = "账号需为 3–64 位英文、数字或 ._-。";
    return;
  }
  if (account.password.length < 12 || account.password.length > 256) {
    error.value = "初始密码需为 12–256 个字符。";
    return;
  }
  account.username = trimmedUsername;
  await act(async () => { await send("/users", account); account.username = ""; account.password = ""; }, "成员已创建");
}
async function allocate() { await act(async () => { await send("/assignments/batch", {...allocation,documentIds:picked.value}); picked.value=[]; }, "任务已分配"); }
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
    events.value = await request(`/assignments/${task.id}/events`);
  } catch (failure) {
    eventsError.value = failure.message || "流转记录加载失败，请重试。";
  } finally {
    eventsLoading.value = false;
  }
}
function resume() {
  if(!busy.value && !loading.value && !draft.value && !management.value)load();
}
onMounted(()=>{load();window.addEventListener("focus",resume);});
onBeforeUnmount(()=>window.removeEventListener("focus",resume));
watch(()=>allocation.assigneeId,id=>{ if(allocation.reviewerId===id)allocation.reviewerId=""; });
</script>
<template>
  <section class="collaboration-view">
    <header class="section-header"><div><h1>{{manage?'用户管理':'团队进度'}}</h1><p>{{ sessionUser.username }} · {{ roles[sessionUser.role] }}</p></div>
      <div class="d-flex flex-wrap gap-2">
        <button class="btn btn-outline-secondary" @click="emit('open-queue')">自动标注队列</button>
        <button class="btn btn-outline-secondary" :disabled="loading || busy" @click="load">刷新</button>
      </div>
    </header>
    <p v-if="error" role="alert" class="feedback error-feedback">{{ error }}</p>
    <ToastStack publisher-only :notice="notice" @received="notice=''"/>
    <Skeleton v-if="loading && !users.length && !assignments.length" layout="team"/>
    <template v-else>
    <div v-if="admin && sessionUser.authEnabled" class="task-actions">
      <button class="btn btn-primary" :disabled="busy" :aria-expanded="management === 'assign'" @click="toggleAllocation">分配文本</button>
      <button class="btn btn-outline-secondary" :disabled="busy" :aria-expanded="management === 'member'" v-if="manage" @click="management = management === 'member' ? '' : 'member'">添加成员</button>
    </div>
    <div v-if="admin && sessionUser.authEnabled && management" class="collaboration-forms">
      <form v-if="management === 'assign'" @submit.prevent="allocate"><h2>分配文本</h2>
        <label>按标题或编号查找（每批最多 100 份）<input v-model="titleQuery" class="form-control" type="search" @input="limit=25" /></label>
        <p v-if="catalogueLoading" role="status" class="muted">正在搜索可分配文本…</p>
        <p v-else-if="!availableDocuments.length">没有匹配的可分配文本。<button type="button" class="text-action" @click="emit('manage-documents')">前往文本库新建或导入</button></p>
        <div class="batch-catalog">
          <table class="table"><thead><tr><th>已选 {{picked.length}}</th><th>文本</th><th>状态</th></tr></thead>
          <tbody><tr v-for="item in availableDocuments.slice(0,limit)" :key="item.id">
          <td><input type="checkbox" v-model="picked" :aria-label="item.title" :value="item.id" :disabled="busy || (picked.length>=100&&!picked.includes(item.id))"/></td>
          <td>{{item.title}}</td><td><span data-state="assigned">待分配</span></td></tr></tbody></table>
          <button type="button" class="text-action" v-if="limit<availableDocuments.length" @click="limit+=25">显示更多</button>
          <button type="button" class="text-action" @click="picked=[]">清空选择</button>
        </div>
        <label>标注员<select v-model="allocation.assigneeId" required class="form-select"><option value="" disabled>选择标注员</option><option v-for="user in users" :key="user.id" :value="user.id">{{ user.username }}</option></select></label>
        <label>验收员<select v-model="allocation.reviewerId" required class="form-select"><option value="" disabled>选择验收员</option><option :disabled="user.id===allocation.assigneeId" v-for="user in users" :key="user.id" :value="user.id">{{ user.username }}</option></select></label>
        <button class="btn btn-primary" :disabled="busy || !picked.length || !allocation.assigneeId || !allocation.reviewerId || allocation.assigneeId===allocation.reviewerId">分配任务</button>
      </form>
      <form v-if="management === 'member'" novalidate @submit.prevent="createAccount"><h2>添加成员</h2>
        <label>账号<input v-model="account.username" required minlength="3" maxlength="64" class="form-control" autocomplete="off" aria-describedby="account-rule" /></label>
        <p id="account-rule" class="muted">3–64 位英文、数字或 ._-</p>
        <label>初始密码<input v-model="account.password" type="password" required minlength="12" maxlength="256" class="form-control" autocomplete="new-password" aria-describedby="password-rule" /></label>
        <p id="password-rule" class="muted">至少 12 个字符</p>
        <label>角色<select v-model="account.role" class="form-select"><option value="member">普通成员</option><option value="admin">管理员</option></select></label>
        <button class="btn btn-outline-secondary" :disabled="busy">创建成员</button>
      </form>
    </div>
    <p v-if="!sessionUser.authEnabled">本机单人模式下无法派发任务。</p>
    <section v-if="manage && admin" class="member-table">
      <div class="person-row" v-for="u in users" :key="u.id">
        <img class="member-avatar" :src="avatars[u.avatar]" alt=""><strong>{{u.username}}</strong><span>{{roles[u.role]}}</span>
        <button v-if="u.id!==sessionUser.id" class="btn btn-outline-secondary" @click="draft={id:u.id,username:u.username,role:u.role,password:''}">编辑账号</button>
        <form v-if="draft?.id===u.id" class="person-row w-100" @submit.prevent="updateMember()">
          <label>账号<input class="form-control" required v-model="draft.username"></label>
          <label>角色<select v-model="draft.role"><option value="admin">管理员</option><option value="member">普通成员</option></select></label>
          <label>重置密码<input type="password" class="form-control" autocomplete="new-password" minlength="12" placeholder="留空保留原密码" v-model="draft.password"></label>
          <button :disabled="busy" class="btn btn-primary">保存</button><button type="button" @click="draft=null" class="text-action">取消</button>
          <button type="button" :disabled="busy" @click="updateMember(true)" class="text-danger text-action">删除账号</button>
        </form>
      </div>
    </section>
    <template v-else>
    <div class="team-counts" aria-label="全团队任务统计">
      <article v-for="(label,key) in states" :key="key" :data-state="key">
        <button class="count-filter" :aria-pressed="scope==='team'&&status===key" @click="scope='team'; status=key; search=''">{{label}}<strong><AnimatedNumber :value="assignments.filter(row=>row.state===key).length"/></strong></button>
      </article>
    </div>

    <details v-if="users.length" class="member-table">
      <summary>成员进度 · {{users.length}} 人</summary>
      <div class="member-columns">
        <button v-for="column in memberColumns" :key="column.id" @click="column.toggleSorting()">
          {{column.columnDef.header}} {{memberOrder(column)==="ascending"?"↑":memberOrder(column)==="descending"?"↓":"↕"}}
        </button>
      </div>
      <details v-for="member in members" :key="member.id">
        <summary class="member-columns">
          <span><img class="member-avatar" :src="avatars[member.avatar]" alt=""/> {{member.username}}</span>
          <span>{{member.total}}</span><span>{{member.done}}</span><span>{{member.left}}</span>
          <span><progress :max="100" :value="member.percent"></progress>{{member.total ? member.percent+'%' : '—'}}</span>
        </summary>
        <p v-if="!member.total">还没有分配任务</p>
        <button class="member-task" v-for="task in member.tasks" :key="task.id" @click="emit('open-document',task.documentId)">
          <span>{{task.title}}</span><span>{{task.assigneeId===member.id?'标注':'验收'}}</span>
          <span :data-state="task.state">{{states[task.state]}}</span>
        </button>
      </details>
    </details>

    <div class="task-filter">
      <h2>协作任务 · {{visibleTasks.length}}</h2>
      <div class="flow-tabs">
        <button v-for="(label,key) in {todo:'待我处理 · '+todo,mine:'我参与的',team:'全团队'}" :key="key"
          :aria-pressed="scope===key" @click="scope=key;status=''">{{label}}</button>
      </div>
      <select class="form-select w-auto" aria-label="任务状态" v-model="status">
        <option value="">全部状态</option><option v-for="(name,key) in states" :key="key" :value="key">{{name}}</option>
      </select>
      <input class="form-control" v-model="search" type="search" aria-label="查找任务" placeholder="文本标题或成员名">
    </div>
    <p v-if="!visibleTasks.length" class="dashboard-empty">当前范围没有任务</p>
    <div v-else class="table-responsive task-scroll" :inert="busy||loading" :aria-busy="busy||loading"><table class="table align-middle collaboration-table"><thead><tr><SortHeader :columns="columns" :order="columnOrder"/><th>处理</th></tr></thead><tbody>
      <tr v-for="task in visibleTasks" :key="task.id"><td><button class="text-action" @click="emit('open-document', task.documentId)">{{ task.title }}</button><p v-if="task.reviewNote" class="task-review-note">{{ task.reviewNote }}</p>
        <small v-if="task.archived">已归档</small>
        <small v-else class="snapshot-caption">{{snapshotNames[task.snapshotState]}}</small>
        </td><td>{{new Date(task.updatedAt).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}}</td>
        <td><span class="actor" :class="{participant:task.participation==='assignee'}" :title="task.assigneeName"><img :src="avatar(task.assigneeId)" alt="">{{ task.assigneeName }}</span></td>
        <td><span class="actor" :class="{participant:task.participation==='reviewer'}" :title="task.reviewerName"><img :src="avatar(task.reviewerId)" alt="">{{ task.reviewerName }}</span></td><td><span :data-state="task.state">{{ states[task.state] }}</span></td><td><div class="task-actions task-row-actions">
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
      </div></td></tr>
    </tbody></table></div>
    <section v-if="selected" class="task-history">
      <h2>{{ selected.title }} · 流转记录</h2>
      <button class="text-action" @click="selected = null">关闭记录</button>
      <p v-if="eventsLoading" role="status">正在载入流转记录…</p>
      <div v-else-if="eventsError" role="alert" class="feedback error-feedback">{{ eventsError }} <button type="button" class="text-action" @click="history(selected)">重试</button></div>
      <p v-else-if="!events.length">暂无流转记录</p>
      <ol v-else><li v-for="event in events" :key="event.id">{{ event.username }} · {{ states[event.toState] }} · {{ new Date(event.createdAt).toLocaleString() }}<p v-if="event.note">{{ event.note }}</p></li></ol>
    </section>
  </template></template></section>
</template>
