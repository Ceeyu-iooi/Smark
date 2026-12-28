<script setup>
import Wordmark from "./Wordmark.vue";
// Vue port of Papilot src/web/main.tsx sidebar and task rows (MIT).
import { computed, onMounted, onUnmounted, ref, watch, nextTick } from "vue";
import { vAttachedMenu } from "../attachedMenu.js";
import { request } from "../api.js";
import ActivityOrb from "./ActivityOrb.vue";
import ModelPicker from "./ModelPicker.vue";
import ActionMenu from "./ActionMenu.vue";
import AppIcon from "./AppIcon.vue";
import { sessionUser } from "../session.js";
import { indexDocumentStatus } from "../annotationPresentation.js";
import { avatarSrc } from "../avatars.js";
import logo from "../assets/smark-logo.png";
const props = defineProps({
  canAssist:Boolean, providers: Array, submission:Object, recentImports:Array,
  jobs: { type: Array, default: () => [] },
  page: String, currentJob:Object, progress:Object, importing:Boolean,
  activeCount: Number,
  workspaceReadState: { type: String, required: true },
  runningCount: Number,
  hasDocument: Boolean,
  documents: { type: Array, default: () => [] },
  currentId: String,
});
const provider = defineModel("provider");
const emit = defineEmits([
  "create", "configure", "assist", "over",
  "navigate",
  "settings", "updates",
  "exit",
  "open",
  "archive",
  "rename",
]);
const collapsed = ref(localStorage.getItem("smark.sidebar") === "collapsed");
// Keep the preview, navigation and document grid aligned with the same bounded width.
const width = ref(240), maximum = ref(392);
let resizeOrigin=null;
function resizeSidebar(value,persist=false) {
  maximum.value=Math.max(216,Math.min(392,Math.floor(innerWidth*.32)));
  width.value=Math.round(Math.min(maximum.value,Math.max(216,value||240)));
  document.querySelector(".workspace-app")?.style.setProperty("--rail-width",width.value+"px");
  if(persist)try { localStorage.setItem("smark.sidebarWidth",String(width.value)); } catch {}
}
function fitRail(){
  resizeSidebar(Number(localStorage.getItem("smark.sidebarWidth")));
}
function grabRail(event){
  if(!event.isPrimary||event.button!==0)return;
  event.currentTarget.setPointerCapture(event.pointerId);
  resizeOrigin={x:event.clientX,width:width.value,id:event.pointerId};
  event.currentTarget.closest(".workspace-app").classList.add("rail-drag");
}
function moveRail(event){
  if(resizeOrigin?.id===event.pointerId)resizeSidebar(resizeOrigin.width+event.clientX-resizeOrigin.x);
}
function releaseRail(event){
  if(resizeOrigin?.id!==event.pointerId)return;
  resizeOrigin=null;
  resizeSidebar(width.value,true);
  document.querySelector(".workspace-app")?.classList.remove("rail-drag");
}
onMounted(()=>{fitRail();window.addEventListener("resize",fitRail);});
onUnmounted(()=>window.removeEventListener("resize",fitRail));
let rememberedPins = [];
try {
  const stored = JSON.parse(localStorage.getItem("smark.pinned") || "[]");
  if (Array.isArray(stored)) rememberedPins = stored;
} catch {}
const pinned = ref(rememberedPins.filter(value => typeof value === "string").slice(0, 16));
const extra = ref([]);
watch([pinned, () => props.documents], async ([ids, rows], _, cleanup) => {
  const missing = ids.filter(id => !rows.some(row => row.id === id));
  extra.value = [];
  if (!missing.length || !rows.length) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  try {
    const result = await request("/documents/pinned?ids=" + encodeURIComponent(missing.join(",")), {signal: controller.signal});
    if (!controller.signal.aborted) extra.value = result;
  } catch { /* The recent page remains usable when pinned metadata is offline. */ }
}, {immediate:true});
const tabBar = ref(null);
watch(() => props.page, async () => {
  await nextTick();
  tabBar.value?.querySelector("[aria-current]")?.scrollIntoView({inline:"nearest",block:"nearest"});
});
function toggleSidebar() {
  collapsed.value = !collapsed.value;
  localStorage.setItem(
    "smark.sidebar",
    collapsed.value ? "collapsed" : "open",
  );
  document
    .querySelector(".workspace-app")
    ?.classList.toggle("sidebar-collapsed", collapsed.value);
}
function toggleNavigation() {
  if (window.matchMedia("(max-width: 760px)").matches)
    expanded.value = !expanded.value;
  else toggleSidebar();
}
function rowActions(item) {
  return [
    {
      label: "重命名…",
      icon: "annotate",
      select: () => emit("rename", item.id),
    },
    {
      label: pinned.value.includes(item.id) ? "取消置顶" : "置顶文本",
      icon: "pin",
      select: () => pin(item),
    },
    {
      label: "删除文本…",
      icon: "trash",
      danger: true,
      select: () => {
        if (window.confirm("移入回收站？原文及标注历史可恢复。"))
          emit("archive", item, true);
      },
    },
  ];
}
function pin(item) {
  pinned.value = pinned.value.includes(item.id)
    ? pinned.value.filter((id) => id !== item.id)
    : [item.id, ...pinned.value].slice(0, 16);
  localStorage.setItem("smark.pinned", JSON.stringify(pinned.value));
}
onMounted(() =>
  document
    .querySelector(".workspace-app")
    ?.classList.toggle("sidebar-collapsed", collapsed.value),
);
const peek = ref(false);
function previewSidebar(event) {
  if (collapsed.value && event.pointerType === "mouse" && innerWidth > 760)
    peek.value = event.clientX <= 10 || (peek.value && event.clientX <= width.value+24);
}
onMounted(() => window.addEventListener("pointermove",previewSidebar));
onUnmounted(() => window.removeEventListener("pointermove",previewSidebar));
watch(collapsed, () => peek.value = false);
const expanded = ref(false),
  query = ref("");
const entries = [
  ["dashboard", "总览", "overview"],
  ["statistics", "统计概览", "chart"],
  ["collaboration", "任务管理", "jobs"],
  ["library", "文本库", "library"],
];
const origin=ref("library");
const section=computed(()=>({
  workspace:origin.value, insights:origin.value, logs:"statistics",
  jobs:"collaboration", users:"collaboration",
}[props.page] || props.page));
watch(section,value=>{ if(entries.some(([id])=>id===value)) origin.value=value; },{immediate:true});
const tabs=computed(()=>{
  if(["workspace","insights"].includes(props.page) || section.value==="library")
    return [entries[3],["workspace","标注工作区","pen"],["insights","文本统计","chart"]];
  if(section.value==="statistics") return [["statistics","标注统计","chart"],["logs","用量统计","jobs"]];
  if(section.value==="collaboration") return [["collaboration","团队进度","overview"],["jobs","任务队列","jobs"],
    ...(sessionUser.value?.role==="admin" && sessionUser.value.authEnabled ? [["users","用户管理","settings"]] : [])];
  return [entries[0],entries[3],entries[2],entries[1]];
});
const matchingRows = computed(() =>
  [...props.documents, ...extra.value]
    .filter(
      (row) =>
        !row.archived &&
        row.title.toLowerCase().includes(query.value.toLowerCase()),
    )
    .toSorted(
      (a, b) =>
        Number(pinned.value.includes(b.id)) -
          Number(pinned.value.includes(a.id)) ||
        String(b.updatedAt).localeCompare(String(a.updatedAt)),
    )
    .slice(0, 16),
);
const recent = computed(() => {
  const statuses = indexDocumentStatus(matchingRows.value, props.jobs);
  return matchingRows.value.map(row => ({ ...row, status: statuses.get(row.id), actions: rowActions(row) }));
});
function navigate(id) {
  peek.value = false;
  emit("navigate", id);
  expanded.value = false;
}
function settings() {
  expanded.value = false;
  emit("settings");
}
function closeDrawer(event) {
  if (event.key === "Escape") peek.value = expanded.value = false;
}
onMounted(() => window.addEventListener("keydown", closeDrawer));
onUnmounted(() => window.removeEventListener("keydown", closeDrawer));
</script>
<template>
  <button
    v-if="expanded"
    class="sidebar-scrim"
    aria-label="关闭导航"
    @click="expanded = false"
  ></button>
  <aside
    class="sidebar"
    :class="{ 'is-open': expanded, 'is-collapsed': collapsed, 'is-peeking': peek }"
    aria-label="工作区导航"
  >
    <div v-if="!collapsed" role="separator" class="rail-handle" :aria-valuetext="width+' 像素'" tabindex="0" aria-label="调整侧栏宽度" aria-orientation="vertical"
      aria-valuemin="216" :aria-valuemax="maximum" :aria-valuenow="width" title="拖动调整宽度，双击还原"
      @pointerdown.prevent="grabRail" @pointermove="moveRail" @lostpointercapture="releaseRail"
      @keydown.left.prevent="resizeSidebar(width-12,true)" @keydown.right.prevent="resizeSidebar(width+12,true)"
      @keydown.home.prevent="resizeSidebar(216,true)" @keydown.end.prevent="resizeSidebar(maximum,true)"
      @dblclick="resizeSidebar(240,true)"/>
    <header class="sidebar-header">
      <button class="project-switcher" aria-label="Smark 首页" @click="navigate('dashboard')">
        <img class="smark-symbol" :src="logo" alt="" width="32" height="32"/><span class="project-switcher-name"><Wordmark/></span></button
      ><button
        class="icon-button collapse-control"
        :aria-label="collapsed ? '固定侧栏' : '收起侧栏'" :aria-expanded="!collapsed"
        @click="toggleSidebar"
      >
        <AppIcon name="panel" />
      </button>
    </header>
    <nav class="sidebar-actions" v-slide aria-label="主导航">
      <button
        v-for="[id, label, icon] in entries"
        :key="id"
        class="nav-link"
        :class="{ active: section === id }"
        :aria-current="section === id ? 'page' : undefined"
        @click="navigate(id)"
      >
        <AppIcon :name="icon" :size="18" /><span class="nav-label">{{
          label
        }}</span
        ><small v-if="id === 'library' && workspaceReadState === 'ready'" class="nav-meta">{{
          activeCount?.toLocaleString()
        }}</small>
      </button>
    </nav>
    <button class="new-text" @click="expanded = false; emit('create')"><AppIcon name="import" :size="18"/>导入数据集</button>
    <div class="task-list-tools">
      <label class="sidebar-search"
        ><AppIcon name="search" :size="16" /><input
          v-model="query"
          type="search"
          placeholder="搜索最近文本"
          aria-label="搜索最近文本" /></label
      >
    </div>
    <div class="task-list" aria-label="最近进行的文本标注">
      <p class="sidebar-section-title">{{ query ? "搜索结果" : "最近文本" }}<span v-if="workspaceReadState === 'ready'">{{ recent.length }}</span></p>
      <div
        v-for="item in recent"
        :key="item.id"
        class="task-row"
        :class="{ active: page === 'workspace' && currentId === item.id }"
      >
        <button
          class="task-open"
          @click="
            emit('open', item.id);
            expanded = false;
          "
        >
          <i class="sheet-icon" aria-hidden="true"/>
          <span :title="item.title">{{ item.title }}</span>
          <small :data-status="item.status">{{ item.status }}</small>
        </button>
        <AppIcon
          v-if="pinned.includes(item.id)"
          class="task-pin"
          name="pin"
          :size="14"
        />
        <ActionMenu :label="'操作 ' + item.title" :actions="item.actions" />
      </div>
      <p v-if="workspaceReadState !== 'ready'" class="task-list-empty" role="status">
        {{ workspaceReadState === "loading" ? "正在读取最近文本…" : "最近文本暂不可用" }}
      </p>
      <p v-else-if="!recent.length" class="task-list-empty">
        {{ query ? "没有匹配的文本" : "打开文本后，在这里继续标注" }}
      </p>
    </div>
    <footer class="sidebar-footer">
      <button class="brand" popovertarget="member-actions">
        <img class="member-avatar" :src="avatarSrc(sessionUser)" alt=""/><span><small>{{
            sessionUser?.displayName || sessionUser?.username || "本机用户"
          }}</small></span
        ></button
      ><button class="icon-button" aria-label="设置" @click="settings">
        <AppIcon name="settings" :size="20" />
      </button>
      <div v-attached-menu:top popover="auto" id="member-actions" ref="memberMenu">
        <button @click="$refs.memberMenu.hidePopover();settings()"><AppIcon name="settings"/>设置</button>
        <button @click="$refs.memberMenu.hidePopover();expanded=false;emit('updates')"><AppIcon name="bell"/>更新日志</button>
        <a href="/developer"><AppIcon name="code"/>开发者中心</a>
        <button class="sign-out" @click="$refs.memberMenu.hidePopover();emit('exit')"><AppIcon name="logout"/>{{sessionUser?.authEnabled?'退出登录':'退出工作区'}}</button>
      </div>
    </footer>
  </aside>
  <header class="workspace-navigation">
    <button
      class="icon-button sidebar-toggle"
      :aria-label="collapsed ? '展开侧栏' : '切换导航'"
      :aria-expanded="expanded"
      @click="toggleNavigation"
    >
      <AppIcon name="panel" /></button>
    <nav ref="tabBar" v-slide class="glass-tabs" aria-label="工作区页面">
      <button v-for="[id,label,icon] in tabs" :key="id" :disabled="['workspace','insights'].includes(id) && !hasDocument"
        :aria-current="page === id ? 'page' : undefined" @click="navigate(id)">
        <AppIcon :name="icon" :size="16"/>{{ label }}
      </button>
    </nav>
    <ActivityOrb :can-assist="canAssist" @assist="emit('assist')" @over="emit('over',$event)" :submission="submission" :recent-imports="recentImports" :jobs="jobs" :current-job="currentJob" :progress="progress" :importing="importing" @queue="navigate('jobs')" />
    <ModelPicker v-model="provider" :providers="providers" @configure="emit('configure')"/>
  </header>
</template>

<style scoped>
.sidebar-footer .brand>.member-avatar{width:29px;height:29px}
</style>
