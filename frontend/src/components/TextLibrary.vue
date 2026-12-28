<script setup>
// Papilot LibraryPanel row, work header and two-pane composition ported to Vue.
import { nextTick, computed, ref, watch } from "vue";
import { sessionUser } from "../session.js";
import { request, send } from "../api.js";
import SnapshotCover from "./SnapshotCover.vue";
import AppIcon from "./AppIcon.vue";
import LibrarySummary from "./LibrarySummary.vue";
import DocumentHistory from "./DocumentHistory.vue";
import { indexDocumentStatus } from "../annotationPresentation.js";
const props = defineProps({ jobs: { type: Array, default: () => [] }, documents: Array, pendingCount: Number, busy: Boolean, archivedBatch: Number, removedRow: Object });
const emit = defineEmits([
  "team", "select", "open", "purged", "notice",
  "create",
  "import",
  "archive",
  "batch",
  "bulk-archive",
]);
const query = ref(""),
  filter = ref("all"),
  selectedId = ref(null),
  selection = ref(new Map()),
  page = ref(1),
  tab = ref("summary"),
  shown = ref([]),
  total = ref(0),
  fetching = ref(true),
  selecting = ref(false),
  failure = ref(""),
  reload = ref(0),
  snapshot = ref(null);
const statuses = computed(() => indexDocumentStatus(shown.value, props.jobs));
const pages = computed(() => Math.max(1, Math.ceil(total.value / 24)));
const selected = computed(() => shown.value.find(row => row.id === selectedId.value));
const checked = computed(() => shown.value.filter(row => selection.value.has(row.id)).length);
const admin=computed(()=>sessionUser.value?.authEnabled && sessionUser.value.role==="admin");
const filters=computed(()=>[
  ["done","已标注"],["todo","待标注"],["all","全部"],
  ...(sessionUser.value?.authEnabled?[["mine","我的任务"]]:[]),
  ...(admin.value?[["unassigned","待分配"]]:[]),["archived","回收站"],
]);
const scope = computed(() => new URLSearchParams({
  assignment: ["mine","unassigned"].includes(filter.value)?filter.value:"all",
  query: query.value.trim(), archived: String(filter.value === "archived"),
  pending: String(filter.value === "todo"), annotated:String(filter.value==="done"),
}).toString());
watch(()=>props.jobs.filter(job=>["success","partialFailure"].includes(job.state)).map(job=>job.id).join(","),()=>{
  if(["todo","done"].includes(filter.value)) {
    selection.value.clear();
    reload.value++;
  }
});
watch(scope, () => {
  page.value = 1;
  selection.value.clear();
  selectedId.value = null;
});
watch(() => props.archivedBatch, () => selection.value.clear());
watch(() => props.removedRow, row => { if (row) selection.value.delete(row.id); });
watch(selected,row=>emit("select",row));
watch([selectedId, () => selected.value?.currentSnapshotId], () => snapshot.value = null);
let generation = 0;
watch([scope, page, () => props.documents, reload], ([criteria, number], old, cleanup) => {
  const controller = new AbortController();
  const key = ++generation;
  fetching.value = true;
  selecting.value = false;
  failure.value = "";
  const timer = setTimeout(async () => {
    try {
      const data = await request("/documents?" + criteria + "&page=" + number + "&size=24", { signal: controller.signal });
      if (controller.signal.aborted || key !== generation) return;
      total.value = data.total;
      if (number > pages.value) { page.value = pages.value; return; }
      shown.value = data.rows;
      if (!selected.value) selectedId.value = null;
    } catch (error) {
      if (!controller.signal.aborted) failure.value = error.message;
    } finally {
      if (!controller.signal.aborted) fetching.value = false;
    }
  }, old.length && new URLSearchParams(criteria).get("query") !== new URLSearchParams(old[0]).get("query") ? 240 : 0);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true });
function toggle(row, on) {
  if (on) selection.value.set(row.id, row);
  else selection.value.delete(row.id);
}
async function selectAll() {
  const key = generation;
  selecting.value = true;
  try {
    const data = await request("/documents?" + scope.value + "&selection=true");
    if (generation !== key) return;
    selection.value = new Map(data.map(row => [row.id, row]));
    total.value = data.length;
    if (!data.length) reload.value++;
  } catch (error) {
    if (generation === key) failure.value = error.message;
  } finally {
    if (generation === key) selecting.value = false;
  }
}
function pick(row) {
  selectedId.value = row.id;
  tab.value = "summary";
}
function remove(row) {
  if (
    window.confirm(
      `将“${row.title}”移入回收站？原文和标注历史可恢复；现有分配会解除，未完成的标注任务会终止。`,
    )
  )
    emit("archive", row, true);
}
const date = (value) =>
  value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—";

const compact=ref(false), batch=ref(false), operation=ref(), waiting=ref(false);
const members=ref([]), recipient=ref(""), reviewer=ref(""), targets=ref([]), problem=ref(""), deleting=ref(false);
const assignments=ref(null), assignmentError=ref("");
import {handoff as taskNames} from "../assignment.js";
let taskRead=0;
async function loadAssignments(){
  const ticket=++taskRead;
  try{
    const rows=await request("/assignments");
    if(ticket!==taskRead)return;
    assignments.value=new Map(rows.map(row=>[row.documentId,row]));
    assignmentError.value="";
  } catch(error){
    if(ticket===taskRead){ assignments.value=null; assignmentError.value=error.message; }
  }
}
if(sessionUser.value?.authEnabled) watch([reload,()=>props.documents],loadAssignments,{immediate:true});
const selectedTask=computed(()=>assignments.value?.get(selectedId.value));
async function prepare(rows, purge=false) {
  targets.value=rows.map(({id,title,rowVersion})=>({id,title,rowVersion}));
  deleting.value=purge;
  problem.value=recipient.value="";
  reviewer.value=sessionUser.value.id;
  members.value=[];
  await nextTick();
  operation.value.showModal();
  if (purge) { operation.value.querySelector("[data-dismiss]")?.focus({preventScroll:true}); return; }
  if(rows.length>100) { problem.value="每批最多分配 100 份文本，请减少选择。"; return; }
  waiting.value=true;
  try {
    await loadAssignments();
    if(!assignments.value) throw new Error("暂时无法核对任务，请重试。");
    const conflicts=rows.filter(row=>assignments.value.has(row.id));
    if(conflicts.length) throw new Error("有 "+conflicts.length+" 份文本已分配，请取消选择后再派发。");
    members.value=await request("/team");
  }
  catch(error) { problem.value=error.message; }
  finally { waiting.value=false; }
}
async function commit() {
  if (waiting.value) return;
  waiting.value=true;

  try {
    if(deleting.value) {
      await send("/documents/purge-selection",targets.value.map(({id,rowVersion})=>({id,rowVersion})));
      selection.value.clear();
      batch.value=false;
      selectedId.value=null;
      reload.value++;
      emit("purged",targets.value.map(row=>row.id));
    } else {
      await send("/assignments/batch",{documentIds:targets.value.map(item=>item.id),assigneeId:recipient.value,reviewerId:reviewer.value});
      await loadAssignments();
      reload.value++;
      selection.value.clear();
    }
    emit("notice",deleting.value?"文本已彻底删除":"已分配 "+targets.value.length+" 份文本");
    operation.value.close();
  } catch(error) { problem.value=error.message; }
  finally { waiting.value=false; }
}
</script>
<template>
  <div class="library-panel" :data-detail="selected ? 'true' : undefined">
    <div class="library-body">
      <section class="library-list-pane" aria-label="文本列表">
        <header class="library-header">
          <div>
            <h2>{{ fetching ? "…" : total.toLocaleString() }} 份文本</h2>
            <p class="library-note">
              {{
                pendingCount.toLocaleString()
              }}
              份未保存
            </p>
          </div>
          <div class="button-row">
            <button
              class="button secondary"
              :disabled="busy"
              @click="emit('import')"
            >
              <AppIcon name="import" :size="16" />导入</button
            ><button
              class="icon-button"
              aria-label="新建文本"
              @click="emit('create')"
            >
              <AppIcon name="plus" :size="18" />
            </button>
          </div>
        </header>
        <label class="library-search"
          ><AppIcon name="search" :size="16" /><input
            v-model="query"
            type="search"
            placeholder="搜索文本及标题"
            aria-label="搜索文本及标题"
        /></label>
        <div class="list-controls"><div v-slide class="switcher" aria-label="文本筛选">
          <button
            v-for="[id, label] in filters"
            :key="id"
            :aria-pressed="filter === id"
            :aria-selected="filter === id"
            @click="filter = id"
          >
            {{ label }}
          </button>
        </div>
        <div v-slide class="switcher">
          <button v-for="mode in [false,true]" :aria-label="mode?'简略列表':'详细列表'" :aria-pressed="compact===mode" @click="compact=mode"><AppIcon :name="mode?'rows':'panel'" :size="16"/></button>
        </div>
        <button class="icon-button" aria-label="批量操作" :aria-pressed="batch" @click="batch=!batch;selection.clear()"><AppIcon name="batch"/></button>
        </div>
        <div v-if="failure" class="feedback error-feedback" role="alert">
          {{ failure }} <button class="text-action" @click="reload++">重试</button>
        </div>
        <Skeleton v-else-if="fetching" layout="library-list"/>
        <fieldset v-else-if="shown.length && (batch||selection.size||filter==='archived')" class="batch-tools"
          :disabled="busy || selecting">
          <label><input type="checkbox" :checked="checked === shown.length"
            :indeterminate="checked > 0 && checked < shown.length"
            @change="shown.forEach(row => toggle(row, $event.target.checked))" />本页 {{ shown.length }} 份</label>
          <button v-if="total > shown.length && selection.size !== total" @click="selectAll">
            {{ selecting ? '正在选择…' : '全选 ' + total.toLocaleString() + ' 份' }}
          </button>
          <template v-if="selection.size">
            <strong>已选 {{ selection.size }}</strong>
            <button v-if="filter==='archived'" class="danger-text" @click="prepare([...selection.values()],true)">彻底删除</button>
            <template v-else><button @click="emit('batch', Array.from(selection.values()))">批量标注</button>
            <button v-if="admin" @click="prepare([...selection.values()])">批量分配</button>
            <button class="danger-text" @click="emit('bulk-archive', Array.from(selection.values()))">批量删除</button></template>
            </template><button @click="selection.clear();batch=false">取消</button>
        </fieldset>
        <div class="library-list-scroll" :aria-busy="fetching">
          <ul v-if="!fetching && !failure" class="library-list" :class="{concise:compact}" :key="String(compact)">
            <li
              v-for="item in shown"
              :key="item.id"
              class="library-item"
              :data-selected="selectedId === item.id"
            >
              <input
                :checked="selection.has(item.id)" :disabled="busy || selecting" @change="toggle(item, $event.target.checked)"
                type="checkbox"
                :value="item.id"
                :aria-label="`选择 ${item.title}`"
              /><button
                class="library-row" :disabled="busy"
                :aria-current="selectedId === item.id ? 'true' : undefined"
                @click="pick(item)"
              >
                <span class="sheet-icon"/><span class="library-row-text"
                  ><span class="library-byline">{{ item.title }}<small v-if="assignments?.has(item.id)"> · {{taskNames[assignments.get(item.id).state]}}</small></span
                  ><span class="library-row-title">{{
                    item.preview || "打开文本查看正文"
                  }}</span
                  ><span class="library-row-meta"
                    ><span>{{ date(item.updatedAt) }}</span
                    ><span class="library-state" :data-state="statuses.get(item.id)">{{
                      statuses.get(item.id)
                    }}</span></span
                  ></span
                >
              </button>
              <button v-if="admin&&!item.archived&&!assignments?.has(item.id)" class="button secondary dispatch" @click="prepare([item])">分配</button>
            </li>
          </ul>
          <p v-if="!fetching && !failure && !shown.length" class="library-empty">
            {{ query ? "没有匹配的文本，试试其他关键词" : "这里还没有文本" }}
          </p>
        </div>
        <footer class="list-footer">
          <button
            class="button secondary"
            :disabled="fetching || selecting || busy || page <= 1"
            @click="page--"
          >
            上一页</button
          ><span>{{ page }} / {{ pages }}</span
          ><button
            class="button secondary"
            :disabled="fetching || selecting || busy || page >= pages"
            @click="page++"
          >
            下一页
          </button>
        </footer>
      </section>
      <section class="library-detail-pane" aria-label="文本详情">
        <template v-if="selected"
          ><button
            class="button secondary library-back"
            @click="selectedId = null"
          >
            返回列表
          </button>
          <article class="library-work">
            <div class="library-work-head">
              <SnapshotCover :row="selected" :snapshot="snapshot" />
              <div class="library-work-meta">
                <h2 class="library-work-title">{{ selected.title }}</h2>
                <p class="library-work-venue">
                  更新于 {{ date(selected.updatedAt) }}
                </p>
                <span class="library-state" :data-state="statuses.get(selected.id)">{{ selected.archived ? '回收站' : statuses.get(selected.id) }}</span>
                <p v-if="assignmentError" role="alert">任务读取失败 <button class="text-action" @click="loadAssignments">重试</button></p>
                <p v-else-if="selectedTask" class="task-context">
                  <span :data-state="selectedTask.state">{{taskNames[selectedTask.state]}}</span>
                  {{selectedTask.assigneeName}} 标注 · {{selectedTask.reviewerName}} 验收
                  <button class="text-action" @click="emit('team')">查看任务</button>
                </p>
                <p v-else-if="assignments" class="muted">团队共享 · 尚未分配</p>
                <div class="library-work-actions">
                  <button
                    class="button primary"
                    :disabled="busy" @click="emit('open', selected.id)"
                  >
                    <AppIcon name="annotate" :size="16" />打开标注</button
                  ><button
                    class="button secondary"
                    @click="
                      selected.archived
                        ? emit('archive', selected, false)
                        : remove(selected)
                    "
                  >
                    {{ selected.archived ? "恢复文本" : "删除文本" }}
                  </button><button v-if="selected.archived" class="button secondary danger-text" @click="prepare([selected],true)">彻底删除</button>
                </div>
              </div>
            </div>
            <nav class="library-filter" aria-label="文本详情视图">
              <button
                :aria-selected="tab === 'summary'"
                @click="tab = 'summary'"
              >
                概要</button
              ><button
                :aria-selected="tab === 'history'"
                @click="tab = 'history'"
              >
                更改历史
              </button>
            </nav>
            <DocumentHistory
              v-if="tab === 'history'"
              :document-id="selected.id"
            />
            <div v-show="tab !== 'history'" class="library-text-summary">
              <LibrarySummary
                :document-id="selected.id"
                :snapshot-id="selected.currentSnapshotId" @loaded="snapshot = $event"
              />

            </div>
          </article></template
        >
        <div v-else class="library-detail-empty">
          <AppIcon name="library" :size="32" />
          <h2>选择一份文本</h2>
          <p>查看概要、更改历史，或继续标注</p>
          <button class="button secondary" @click="emit('create')">
            <AppIcon name="plus" :size="16" />新建文本
          </button>
        </div>
      </section>
    </div>
  </div>
  <dialog ref="operation" class="flow-operation" :class="{'trash-confirm':deleting}" aria-labelledby="operation-title"
    :aria-describedby="deleting ? 'trash-impact trash-protection' : undefined" @cancel="waiting && $event.preventDefault()">
      <template v-if="deleting">
        <div class="trash-heading"><span class="trash-icon" aria-hidden="true"><AppIcon name="trash" :size="20"/></span>
          <h2 id="operation-title">永久删除 <strong>{{ targets.length }}</strong> 份文本</h2></div>
        <ul class="trash-impact" id="trash-impact">
          <li><strong>永久删除，无法恢复。</strong></li><li>同时删除修订、标注快照及相关协作任务与历史。</li>
        </ul>
        <ul class="trash-files" aria-label="将删除的文件">
          <li v-for="row in targets.slice(0,3)" :key="row.id"><AppIcon name="file" :size="16"/><span :title="row.title">{{row.title}}</span></li>
          <li v-if="targets.length>3" class="trash-more">另有 {{targets.length-3}} 份</li>
        </ul>
        <p id="trash-protection" class="trash-protection">如有文本已恢复或版本变化，整批不删除。</p>
      </template>
      <template v-else>
        <h2 id="operation-title">分配文本 · {{targets.length}} 份</h2>
        <label>标注成员<select v-model="recipient" class="form-select"><option value="">请选择成员</option><option v-for="m in members" :value="m.id">{{m.username}}</option></select></label>
        <label>验收成员<select v-model="reviewer" class="form-select"><option v-for="m in members" :disabled="m.id===recipient" :value="m.id">{{m.username}}</option></select></label>
        <p v-if="recipient===reviewer">请由另一位成员验收。</p>
      </template>
      <p v-if="problem" role="alert" class="text-danger operation-error">{{problem}}</p>
      <footer :class="{'trash-footer':deleting}"><button data-dismiss class="button secondary" :disabled="waiting" @click="operation.close()">取消</button>
      <button class="btn" :class="deleting ? 'btn-danger trash-submit' : 'btn-primary'" :disabled="waiting||(!deleting&&(!recipient||recipient===reviewer||!members.length))" @click="commit">{{deleting?'确认彻底删除':'确认分配'}}</button></footer>
    </dialog>
</template>

<style scoped>
.list-controls{flex-wrap:wrap;row-gap:6px}
.list-controls>.switcher:first-child{display:flex;overflow:auto;max-width:100%;min-width:0}
.list-controls>.switcher:first-child button{white-space:nowrap;flex-shrink:0}
dialog.trash-confirm{width:min(430px,calc(100vw - 28px));max-height:calc(100dvh - 32px);overflow:auto;overscroll-behavior:contain}
.trash-heading{display:flex;align-items:center;gap:12px;margin:0 0 14px}
.trash-icon{display:grid;place-items:center;width:40px;height:40px;border-radius:12px;color:var(--bs-danger-text-emphasis,#852a32);background:color-mix(in srgb,var(--bs-danger,#cc3244) 11%,var(--raised,white));flex:none}
.trash-heading h2{margin:0;font-size:clamp(19px,3vw,23px);letter-spacing:-.035em;line-height:1.3;color:var(--text);font-weight:650}
.trash-heading strong{color:var(--red,#b72938);font-variant-numeric:tabular-nums}
.trash-impact{margin:0 0 17px;padding-inline-start:18px;font-size:13px;line-height:1.65;color:var(--text-2);list-style:disc}
.trash-impact li::marker{color:var(--text-3,#7c8592)}.trash-impact strong{font-weight:600;color:var(--text)}
.trash-files{display:grid;list-style:none;margin:0;padding:6px 12px;border:1px solid var(--line);border-radius:var(--r,10px)}
.trash-files li{display:flex;min-width:0;align-items:center;gap:8px;padding:5px 0;color:var(--text);font-size:13px;line-height:1.4}
.trash-files li svg{flex:none;color:var(--text-2)}.trash-files li span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.trash-files .trash-more,.trash-protection{color:var(--text-2);font-size:12px}.trash-files .trash-more{padding-left:24px}
.trash-protection{margin:10px 0 0;line-height:1.5}.operation-error{margin:10px 0 0;font-size:13px;line-height:1.5}
dialog.trash-confirm footer.trash-footer{margin:18px 0 0;padding:0;gap:8px;background:transparent;border:0;box-shadow:none}
.trash-footer .trash-submit{background:var(--bs-danger,#bd2a3b);color:white;border-color:var(--bs-danger,#bd2a3b);font-weight:600}
.trash-footer .trash-submit:hover{filter:brightness(.94)}.trash-footer button{min-height:38px}
@media(max-width:420px){dialog.trash-confirm{padding:18px}.trash-files{padding:5px 10px}.trash-impact{margin-bottom:12px}}
</style>
