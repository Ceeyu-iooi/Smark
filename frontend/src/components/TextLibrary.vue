<script setup>
// Papilot LibraryPanel row, work header and two-pane composition ported to Vue.
import { computed, ref, watch } from "vue";
import { sessionUser } from "../session.js";
import { request, send } from "../api.js";
import SnapshotCover from "./SnapshotCover.vue";
import AppIcon from "./AppIcon.vue";
import LibrarySummary from "./LibrarySummary.vue";
import DocumentHistory from "./DocumentHistory.vue";
import { indexDocumentStatus } from "../annotationPresentation.js";
const props = defineProps({ jobs: { type: Array, default: () => [] }, documents: Array, pendingCount: Number, busy: Boolean, archivedBatch: Number, removedRow: Object });
const emit = defineEmits([
  "select", "open", "purged", "notice",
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
const scope = computed(() => new URLSearchParams({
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
watch(() => props.removedRow, row => selection.value.delete(row.id));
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
      `将“${row.title}”移入回收站？原文和标注历史会保留，可以恢复。`,
    )
  )
    emit("archive", row, true);
}
const date = (value) =>
  value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—";

const compact=ref(false), batch=ref(false), operation=ref(), waiting=ref(false);
const members=ref([]), recipient=ref(""), reviewer=ref(""), targets=ref([]), problem=ref(""), deleting=ref(false);
const admin=computed(()=>sessionUser.value?.authEnabled && sessionUser.value.role==="admin");
async function prepare(rows, purge=false) {
  targets.value=rows;
  deleting.value=purge;
  problem.value=recipient.value="";
  reviewer.value=sessionUser.value.id;
  members.value=[];
  operation.value.showModal();
  if (purge) return;
  if(rows.length>100) { problem.value="每批最多分配 100 份文本，请减少选择。"; return; }
  waiting.value=true;
  try { members.value=await request("/team"); }
  catch(error) { problem.value=error.message; }
  finally { waiting.value=false; }
}
async function commit() {
  if (waiting.value) return;
  waiting.value=true;
  const row=targets.value[0];
  try {
    if(deleting.value) {
      await send("/documents/"+row.id+"/purge",{rowVersion:row.rowVersion});
      selectedId.value=null;
      reload.value++;
      emit("purged",row.id);
    } else {
      await send("/assignments/batch",{documentIds:targets.value.map(item=>item.id),assigneeId:recipient.value,reviewerId:reviewer.value});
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
            v-for="[id, label] in [
              ['done','已标注'], ['todo', '待标注'],
              ['all', '全部'],
              ['archived', '回收站'],
            ]"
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
        <button v-if="filter!=='archived'" class="icon-button" aria-label="批量操作" :aria-pressed="batch" @click="batch=!batch;selection.clear()"><AppIcon name="batch"/></button>
        </div>
        <div v-if="failure" class="feedback error-feedback" role="alert">
          {{ failure }} <button class="text-action" @click="reload++">重试</button>
        </div>
        <Skeleton v-else-if="fetching"/>
        <fieldset v-else-if="filter !== 'archived' && shown.length && (batch||selection.size)" class="batch-tools"
          :disabled="busy || selecting">
          <label><input type="checkbox" :checked="checked === shown.length"
            :indeterminate="checked > 0 && checked < shown.length"
            @change="shown.forEach(row => toggle(row, $event.target.checked))" />本页 {{ shown.length }} 份</label>
          <button v-if="total > shown.length && selection.size !== total" @click="selectAll">
            {{ selecting ? '正在选择…' : '全选 ' + total.toLocaleString() + ' 份' }}
          </button>
          <template v-if="selection.size">
            <strong>已选 {{ selection.size }}</strong>
            <button @click="emit('batch', Array.from(selection.values()))">批量标注</button>
            <button v-if="admin" @click="prepare([...selection.values()])">批量分配</button>
            <button class="danger-text" @click="emit('bulk-archive', Array.from(selection.values()))">批量删除</button>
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
                v-if="!item.archived"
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
                  ><span class="library-byline">{{ item.title }}</span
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
              <button v-if="admin&&!item.archived" class="button secondary dispatch" @click="prepare([item])">分配</button>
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
                <span class="library-state">{{
                  selected.archived
                    ? "回收站"
                    : selected.currentSnapshotId
                      ? "已保存快照"
                      : statuses.get(selected.id)
                }}</span>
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
              <h3>文本预览</h3>
              <p>{{ selected.preview || "打开标注工作台阅读完整原文" }}</p>
              <dl>
                <div>
                  <dt>当前保存结果</dt>
                  <dd>
                    {{
                      selected.currentSnapshotId
                        ? "已有标注快照"
                        : "尚未保存标注"
                    }}
                  </dd>
                </div>
                <div>
                  <dt>来源</dt>
                  <dd>
                    {{
                      selected.source?.kind === "corpus"
                        ? "导入数据集"
                        : "工作空间文本"
                    }}
                  </dd>
                </div>
              </dl>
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
  <dialog ref="operation" class="flow-operation" @cancel="waiting && $event.preventDefault()">
      <h2>{{deleting?'彻底删除文本？':'分配文本 · '+targets.length+' 份'}}</h2>
      <p v-if="deleting">将删除《{{targets[0]?.title}}》及其修订、任务和标注快照。无法恢复。</p>
      <template v-else>
        <label>标注成员<select v-model="recipient" class="form-select"><option value="">请选择成员</option><option v-for="m in members" :value="m.id">{{m.username}}</option></select></label>
        <label>验收成员<select v-model="reviewer" class="form-select"><option v-for="m in members" :disabled="m.id===recipient" :value="m.id">{{m.username}}</option></select></label>
        <p v-if="recipient===reviewer">请由另一位成员验收。</p>
      </template>
      <p role="alert" class="text-danger">{{problem}}</p>
      <footer><button class="button secondary" :disabled="waiting" @click="operation.close()">取消</button>
      <button class="btn btn-primary" :disabled="waiting||(!deleting&&(!recipient||recipient===reviewer))" @click="commit">{{deleting?'确认彻底删除':'确认分配'}}</button></footer>
    </dialog>
</template>
