<script setup>
import { outsideDialog } from './backdrop.js';
import {version} from "../package.json";
import {
  computed,
  shallowRef,
  defineAsyncComponent,
  nextTick,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watch,
} from "vue";
import { selectionMap } from "./selectionRange.js";
import AnnotationCanvas from "./components/AnnotationCanvas.vue";
import { rawFromLayers, captureEdit, restoreEdit, parseWords, selectedItem, sourceDraftChanged } from "./manualDraft.js";
import AppIcon from "./components/AppIcon.vue";
import Hint from "./components/Hint.vue";
const StatisticsView = defineAsyncComponent(() => import("./components/StatisticsView.vue"));
import DocumentInsights from "./components/DocumentInsights.vue";
const ModelLogs = defineAsyncComponent(() => import("./components/ModelLogs.vue"));
import ModelProviders from "./components/ModelProviders.vue";
import ExtraLayerEditor from "./components/ExtraLayerEditor.vue";
import TextLibrary from "./components/TextLibrary.vue";
import MaterialChooser from "./components/MaterialChooser.vue";
import ThemeToggle from "./components/ThemeToggle.vue";
import HoverCard from "./components/HoverCard.vue";
import AvatarPicker from "./components/AvatarPicker.vue";
import DocumentHistory from "./components/DocumentHistory.vue";
import ModelPicker from "./components/ModelPicker.vue";
import UpdatesDialog from "./components/UpdatesDialog.vue";
import ToastStack from "./components/ToastStack.vue";
const TextInsights = defineAsyncComponent(() => import("./components/TextInsights.vue"));
import TopNavigation from "./components/TopNavigation.vue";
import ExtractionRail from "./components/ExtractionRail.vue";
import TaskBatch from "./components/TaskBatch.vue";
import LayerStatus from "./components/LayerStatus.vue";
import { activeJob, groupJobs } from "./jobGroups.js";
import DatasetDialog from "./components/DatasetDialog.vue";
import SaveMenu from "./components/SaveMenu.vue";
import { alreadySaved, draftSignature, saveAction } from "./workbenchActions.js";
import DashboardView from "./components/DashboardView.vue";
const CollaborationView = defineAsyncComponent(() => import("./components/CollaborationView.vue"));
import { sessionUser } from "./session.js";
import {
  request,
  send,
  createJobListPublisher,
  taskNames,
  entityNames,
  stateNames,
  labelNames,
} from "./api.js";
import { createRequestId, createAnnotationSubmitter } from "./requestIdentity.js";
import { createRetryRecovery } from "./retryRecovery.js";
import {
  annotationRetryPlan,
  makeRetryChoice,
  isLocalNoEvidence,
  localNoEvidenceReason,
  modelPosFailureReason,
  selectableAnnotationLayers,
  effectiveAnnotationTasks,
  sameHistoryView,
  resolveDisplayLayers,
  chooseCandidate,
  draftEntityReview,
  draftFailedBlockEntities,
  draftModelAssertions,
  reviewLocation,
  executionSummary,
  hybridFallbackSummary,
  hybridLocalEntityComparison,
  sourcePositions as positions,
  visualBreaks as paragraphBreaks,
} from "./annotationPresentation.js";

const props = defineProps({ initialWorkspace: Promise });
const page = ref("dashboard"),
  documents = ref([]),
  jobs = shallowRef([]),
  statistics = ref(null),
  meta = ref(null);
const canAnnotate = computed(
  () => current.value?.permissions?.annotate !== false,
);
const loading = ref(true),
  refreshBusy = ref(false),
  loadError = ref(""),
  notice = ref(""),
  actionError = ref("");
const current = shallowRef(null);
watch(
  () => [page.value, current.value?.id],
  async () => {
    await nextTick();
    document
      .querySelector(".main-content")
      ?.scrollTo({ top: 0, behavior: "instant" });
  },
);
const candidate = shallowRef(null),
  historicalSnapshot = ref(null);
const availableJob = computed(() => current.value && chooseCandidate(current.value, jobs.value));
// Keep only a navigation pointer in this tab. All content is re-authorized and
// reloaded from the server, including jobs that finished while the tab reloaded.
const viewer = sessionUser.value?.id ?? sessionUser.value?.username;
watch(() => [page.value, current.value?.id, candidate.value?.id], ([pageName, id, jobId]) => {
  const workspace = pageName === "workspace" && id ? { viewer, id, jobId } : null;
  window.history.replaceState({ ...window.history.state, workspace }, "");
});
const graphFocus = ref(null);
const accountBusy = ref(false);
const settingsSearch = ref("");
const settingEntries = computed(() => [
  ["general", "通用", "模型 默认 开发者 退出 账户"],
  ["appearance", "外观", "深色 浅色 主题 界面风格 经典 新粗野主义 液态玻璃 纸张 字体 字号 紧凑 动效"],
  ["notifications", "通知", "任务 完成 提醒"],
  ["shortcuts", "快捷键", "键盘 撤销 实体 选区"],
  ["model", "模型 API", "供应商 密钥 key deepseek 阿里云 超时 token"],
  ["usage", "使用统计", "日志 缓存 费用 token 统计"],
]);
const filteredSettingEntries = computed(() => {
  const q = settingsSearch.value.trim().toLowerCase();
  if (!q) return settingEntries.value;
  return settingEntries.value.filter(([, label, keywords]) =>
    `${label} ${keywords}`.toLowerCase().includes(q),
  );
});
async function switchAccount() {
  if (accountBusy.value || !leaveDraft()) return;
  accountBusy.value = true;
  try {
    settingsTab.value = "general";
    settingsSearch.value = "";
    await send("/auth/logout", {});
    location.reload();
  } catch (error) {
    actionError.value = message(error);
  } finally {
    accountBusy.value = false;
  }
}
function shortcut(event) {
  if (editing.value && !saving.value && !event.repeat && !event.isComposing && !event.ctrlKey && !event.metaKey &&
      !event.altKey && !document.querySelector("dialog[open]") &&
      !event.target.closest('input,textarea,select,[contenteditable="true"]')) {
    if (event.key === "Escape" && (anchor.value !== null || selection.value)) {
      event.preventDefault();
      return clearSelection();
    }
    if (selection.value && activeLayer.value === "ner" && /^[1-5]$/.test(event.key)) {
      event.preventDefault();
      return applyEntity(Object.keys(entityNames)[Number(event.key) - 1]);
    }
  }
  if (editing.value && !event.isComposing && !event.altKey &&
      (event.ctrlKey || event.metaKey) && !document.querySelector("dialog[open]") &&
      !event.target.closest('input,textarea,select,[contenteditable="true"]') &&
      ["z", "y"].includes(event.key.toLowerCase())) {
    event.preventDefault();
    travelHistory(event.key.toLowerCase() === "y" || event.shiftKey);
    return;
  }
  if (
    document.querySelector("dialog[open]") ||
    !event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.target.closest('input,textarea,select,[contenteditable="true"]')
  )
    return;
  const destination = { 1: "dashboard", 2: "library", 3: "statistics" }[
    event.key
  ];
  if (destination) {
    event.preventDefault();
    navigate(destination);
  } else if (event.key === ",") {
    event.preventDefault();
    openSettings();
  }
}
onMounted(() => window.addEventListener("keydown", shortcut));
onUnmounted(() => window.removeEventListener("keydown", shortcut));
const activeLayer = ref("ner"),
  focusedIds = ref([]),
  editing = ref(false),
  draftLayers = ref({}),
  selection = ref(null);
const chosenLabel = ref("PERSON"),
  segmentationInput = ref(""),
  allowPartial = ref(false);
const savingDocumentIds = reactive(new Set());
const saving = computed(() => savingDocumentIds.has(current.value?.id));
const conflictPending = ref(false),
  conflictReviewed = ref(true),
  draftBaseSnapshotId = ref(null);
const editorDialog = ref(null),
  modelDialog = ref(null),
  datasetDialog = ref(null);
const editor = reactive({
  id: null,
  rowVersion: null,
  title: "",
  text: "",
  originalTitle: "",
  originalText: "",
});
const editorError = ref(""),
  modelError = ref(""),
  importBusy = ref(false),
  editorBusy = ref(false);
const editorConflict = ref(false),
  editorLatest = ref(null);
const expandedTargets=ref(false);
const modelTargets = ref([]),
  provider = ref("deepseek"),
  annotationMode = ref("hybrid"),
  modelBusy = ref(false),
  retryTarget = ref(null);
const retryEvidence = shallowRef(null), retryPlanBusy = ref(false), retryPlanError = ref("");
let retryPlanSequence = 0;
// Retry choices belong only to this dialog, not the normal new-job preferences.
const retryChoice = reactive(makeRetryChoice());
const dialogMode = computed(() => retryTarget.value ? retryChoice.mode : annotationMode.value);
const dialogProvider = computed({
  get: () => retryTarget.value ? retryChoice.provider : provider.value,
  set: value => {
    if (!retryTarget.value) { provider.value = value; return; }
    if (retryChoice.provider !== value) {
      Object.assign(retryChoice, { provider: value, remoteConsent: false, autoRepair: false });
      modelError.value = "";
    }
  },
});
const hybridOptions = reactive({ remoteConsent: true, autoRepair: true });
const modelOptions = reactive({ remoteConsent: true, autoRepair: true });
const dialogOptions = computed(() => retryTarget.value ? retryChoice : dialogMode.value === "hybrid" ? hybridOptions : modelOptions);
const automaticLayers = Object.fromEntries(Object.entries(taskNames).filter(([id])=>id!=="segmentation"));
const selectedTasks = ref(Object.keys(automaticLayers));
const enabledLayerKeys = computed(() => selectableAnnotationLayers(Object.keys(automaticLayers), annotationMode.value));
const localOnly=computed(()=>retryTarget.value
  ? retryPlan.value?.localOnly
  : annotationMode.value === "local" || (selectedTasks.value.length===1 && selectedTasks.value[0]==="paragraphs"));
function changeAnnotationMode(mode) {
  modelError.value = "";
  if (retryTarget.value) {
    if (retryChoice.mode !== mode)
      Object.assign(retryChoice, { mode, remoteConsent: false, autoRepair: false });
    return;
  }
  annotationMode.value = mode;
  if (mode === "local") selectedTasks.value = selectableAnnotationLayers(selectedTasks.value, mode);
}
const annotationModeLabels={local:"仅本地 NLP",hybrid:"本地 NLP + 第三方大模型",model:"仅第三方大模型"};
const submission=ref(null), recentImports=ref([]);
const extraEditIndices = reactive({}),
  pendingExtraForms = reactive(new Set());
const extraEditIndex = computed({
  get: () => extraEditIndices[activeLayer.value] ?? null,
  set: (value) => {
    extraEditIndices[activeLayer.value] = value;
  },
});
const frequencyMap = computed(() =>
  displayItems.value.reduce((map, item) => {
    const key = JSON.stringify([item.itemText, item.label]);
    map.set(key, (map.get(key) || 0) + (item.spans?.length || 0));
    return map;
  }, new Map()),
);
const itemFrequency = (item) =>
  frequencyMap.value.get(JSON.stringify([item.itemText, item.label])) || 0;
const rowQuery = ref("");
watch([editing, activeLayer], () => { rowQuery.value = ""; });
const detailRows = computed(() => {
  const rows = displayItems.value.map((item, index) => ({ item, index }));
  const query = rowQuery.value.trim().toLowerCase();
  if (!editing.value || !query) return rows;
  return rows.filter(({ item }) => [item.itemText, item.label, entityNames[item.label], labelNames[item.label]]
    .some(value => value?.toLowerCase().includes(query)));
});
watch(editing, (value) => {
  if (!value) {
    pendingExtraForms.clear();
    resetHistory();
  }
});
let pollTimer,
  refreshSequence = 0,
  documentSequence = 0,
  editSession = 0,
  historySequence = 0,
  editorSession = 0;
const archivedBatch = ref(0), removedRow = ref(null);
const activeCount = computed(
  () => statistics.value?.documentCount ?? documents.value.length,
);
const runningJobs = computed(() =>
  jobs.value.filter((job) => ["queued", "running"].includes(job.state)),
);
const inJobTab = (job, tab) => tab === 'all' || (job.state === 'success') === (tab === 'completed');
const jobTab = ref("pending");
const jobOrder = ref("createdAt"), jobDirection = ref(-1);
function sortJobs(field) {
  jobDirection.value = jobOrder.value === field ? -jobDirection.value : 1;
  jobOrder.value = field;
}
const batches=computed(()=>groupJobs(jobs.value));
const jobPage = ref(1);
const jobPageSize = 25;
watch([jobTab, jobOrder, jobDirection], () => { jobPage.value = 1; });
const jobCollator = new Intl.Collator("zh-CN", { numeric: true });
const visibleJobs = computed(() =>
  batches.value.filter(
    (job) => inJobTab(job, jobTab.value),
  ).sort((a,b) => jobDirection.value * jobCollator.compare(a[jobOrder.value], b[jobOrder.value])),
);
const jobPages = computed(() => Math.max(1, Math.ceil(visibleJobs.value.length / jobPageSize)));
watch(() => page.value === "jobs" ? jobPages.value : null, count => {
  if (count) jobPage.value = Math.min(count, jobPage.value);
});
const pageJobs = computed(() => visibleJobs.value.slice((jobPage.value - 1) * jobPageSize, jobPage.value * jobPageSize));
const displayText = computed(
  () =>
    historicalSnapshot.value?.revision.textBody ??
    candidate.value?.request?.text ??
    current.value?.revision.textBody ??
    "",
);
const displayRevisionId = computed(
  () =>
    historicalSnapshot.value?.revisionId ??
    candidate.value?.revisionId ??
    current.value?.currentRevisionId,
);
const isHistorical = computed(
  () =>
    Boolean(historicalSnapshot.value) ||
    displayRevisionId.value !== current.value?.currentRevisionId,
);
const visibleLayers = computed(() =>
  resolveDisplayLayers(
    historicalSnapshot.value,
    candidate.value,
    current.value?.snapshot,
  ),
);
const displayItems = computed(() => editing.value ? draftItems(activeLayer.value) : []);
const displayRevisionNumber = computed(
  () =>
    historicalSnapshot.value?.revision.revisionNumber ??
    (displayRevisionId.value === current.value?.currentRevisionId
      ? current.value?.revision.revisionNumber
      : "历史"),
);
const currentState = computed(() =>
  sourceEditing.value
    ? "原文草稿 · 未保存"
    : editing.value
      ? "人工草稿 · 未保存"
      : historicalSnapshot.value
        ? historicalSnapshot.value.id
          ? "历史快照 · 只读"
          : "历史原文 · 无标注"
        : candidate.value
          ? `自动候选 · ${stateNames[candidate.value.state] || candidate.value.state}`
          : current.value?.snapshot
            ? "已保存快照"
            : "尚未标注",
);

function message(error) {
  return error?.message || "操作未完成，请重试。";
}
function timestamp(value) {
  return value
    ? new Intl.DateTimeFormat("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(value))
    : "";
}
function shortId(value) {
  return value?.slice(0, 8);
}
const beginJobRead = createJobListPublisher(rows => { jobs.value = rows; });
async function refresh(initial) {
  const sequence = ++refreshSequence;
  const publishJobs = beginJobRead();
  refreshBusy.value = true;
  try {
    const started = initial && initial === props.initialWorkspace ? await initial : null;
    if (started?.error) throw started.error;
    const { documents: rows, jobs: nextJobs, statistics: stats, meta: info } =
      started?.data ?? await request("/workspace");
    if (sequence !== refreshSequence) return;
    publishJobs(nextJobs);
    documents.value = rows;
    statistics.value = stats;
    meta.value = info;
    loadError.value = "";
  } catch (error) {
    if (sequence === refreshSequence) loadError.value = message(error);
  } finally {
    if (sequence === refreshSequence) {
      loading.value = false;
      refreshBusy.value = false;
    }
  }
}
function leaveDraft() {
  const sourceDirty = sourceEditing.value && sourceDraftChanged(editor);
  return (
    (!editing.value && !sourceDirty) ||
    window.confirm("修改尚未保存，确定放弃本次修改？")
  );
}
const preview=ref(null), hiddenTags=ref([]);
const reportTask = ref(null);
const reportDocument=computed(()=>{
  const version=historicalSnapshot.value;
  if(!version)return current.value;
  return {...current.value,revision:version.revision,currentSnapshotId:version.id,snapshot:version.id?version:null};
});
function selectPreview(row){
  if(page.value!=="library")return;
  documentSequence++;
  preview.value=row;
}
function viewFrequencies(task) {
  // Never discard an active draft or present a candidate as a saved report.
  if (editing.value || sourceEditing.value || candidate.value || !reportDocument.value?.snapshot) return;
  reportTask.value = task;
  navigate("insights");
}
function navigate(destination) {
  if (destination !== "insights") reportTask.value = null;
  if(["insights","workspace"].includes(destination) && page.value==="library" && preview.value) {
    openDocument(preview.value.id,false,null,destination,preview.value);
    return;
  }

  if (archiveBusy.value || page.value === destination) return;
  if (!leaveDraft()) return;
  documentSequence++;
  editSession++;
  editing.value = false;
  sourceEditing.value = false;
  preview.value=null;
  page.value = destination;
  actionError.value = "";
  selection.value = null;
  if (destination === "statistics") refresh();
}
function displayDocument(document, restored = null, destination = "workspace") {
  current.value = document;
  candidate.value = restored;
  historicalSnapshot.value = null;
  focusedIds.value = [];
  editing.value = false;
  editSession++;
  conflictPending.value = false;
  conflictReviewed.value = true;
  allowPartial.value = false;
  selection.value = null;
  inspectLayer("ner");
  segmented.value = false;
  page.value = destination;
}
async function openDocument(id, recover = true, preferredJob = null,destination="workspace",expected=null) {
  if (archiveBusy.value) return false;
  if (!leaveDraft()) return false;
  editing.value = false;
  sourceEditing.value = false;
  editSession++;
  const session = editSession;
  const sequence = ++documentSequence;
  actionError.value = "";
  notice.value = "";
  try {
    // Start a likely candidate read early. Recheck the document revision before displaying it.
    const row = recover && (preview.value?.id === id ? preview.value : documents.value.find(item => item.id === id));
    const hint = row && !row.currentSnapshotId && !preferredJob && chooseCandidate(row, jobs.value);
    const pending = hint && request("/jobs/" + hint.id).then(detail => ({ detail }), error => ({ error }));
    const document = await request(`/documents/${id}`);
    if (sequence !== documentSequence || session !== editSession) return false;
    if(expected && (expected.currentSnapshotId!==document.currentSnapshotId ||
        (expected.currentRevisionId && expected.currentRevisionId!==document.currentRevisionId))){
      actionError.value="文本已有新版本，请刷新文本库再打开。";
      return false;
    }
    let restored = null;
    const latest = recover && !document.archived && chooseCandidate(document, jobs.value);
    const target = recover && !document.archived && preferredJob && jobs.value.find(job => job.id === preferredJob &&
      job.documentId === id && job.revisionId === document.currentRevisionId);
    const job = (target && chooseCandidate(document, [target], preferredJob)) || latest;
    if (job && (!document.snapshot || job.id === preferredJob)) {
      try {
        const prefetched = hint?.id === job.id ? await pending : null;
        if (prefetched?.error) throw prefetched.error;
        const detail = prefetched?.detail ?? await request("/jobs/" + job.id);
        if (detail.id === job.id && chooseCandidate(document, [detail], preferredJob)) restored = detail;
      } catch (error) {
        if (sequence === documentSequence) actionError.value = "候选加载失败，仍可从任务记录打开。" + message(error);
      }
      if (sequence !== documentSequence || session !== editSession) return false;
    }
    displayDocument(document, restored, destination);
    return true;
  } catch (error) {
    if (sequence !== documentSequence || session !== editSession) return false;
    actionError.value = message(error);
    return false;
  }
}
async function openSubmittedSnapshot(documentId, snapshotId) {
  if (!(await openDocument(documentId, false))) return;
  // Submitted snapshots and the history panel compete for the same preview.
  await viewHistory(snapshotId);
}
async function openCandidate(id) {
  if (!leaveDraft()) return;
  editing.value = false;
  sourceEditing.value = false;
  editorSession++;
  const sequence = ++documentSequence;
  const job = await request(`/jobs/${id}`).catch((error) => {
    actionError.value = message(error);
  });
  if (!job || sequence !== documentSequence) return;
  const opened = await openDocument(job.documentId, false);
  if (
    opened &&
    current.value?.id === job.documentId &&
    page.value === "workspace"
  ) {
    candidate.value = job;
    historicalSnapshot.value = null;
  }
}
function openEditor(document = null) {
  if (editorBusy.value || archiveBusy.value) return;
  if (sourceEditing.value) {
    if (!leaveDraft()) return;
    sourceEditing.value = false;
  }
  editorSession++;
  const text = document?.revision.textBody ?? "";
  Object.assign(editor, {
    id: document?.id ?? null,
    rowVersion: document?.rowVersion ?? null,
    title: document?.title ?? "",
    text,
    originalTitle: document?.title ?? "",
    originalText: text,
  });
  editorError.value = "";
  editorConflict.value = false;
  editorLatest.value = null;
  editorDialog.value.showModal();
}
function closeEditor() {
  if (editorBusy.value) return;
  if (
    sourceDraftChanged(editor) &&
    !window.confirm("文本尚未保存，确定关闭？")
  )
    return;
  editorSession++;
  editorDialog.value.close();
}
async function saveText() {
  if (editorBusy.value) return;
  if (sourceEditing.value && editor.title.trim() === editor.originalTitle && editor.text === editor.originalText) {
    sourceEditing.value = false;
    return;
  }
  const trimmedTitle = editor.title.trim();
  if (!trimmedTitle || Array.from(trimmedTitle).length > 200) {
    editorError.value = "标题需为 1–200 个字符。";
    return;
  }
  if (!editor.text.trim()) {
    editorError.value = "正文不能为空。";
    return;
  }
  if (Array.from(editor.text).length > 10000) {
    editorError.value = "正文不能超过 10,000 个字符。";
    return;
  }
  const savedId = editor.id,
    session = editorSession,
    documentSession = documentSequence,
    wasInline = sourceEditing.value;
  const body = {
    title: trimmedTitle,
    text: editor.text,
    rowVersion: editor.rowVersion,
  };
  const stillOwnsEditor = () =>
    editorSession === session &&
    editor.id === savedId &&
    (!wasInline ||
      (sourceEditing.value &&
        current.value?.id === savedId &&
        documentSequence === documentSession));
  editorBusy.value = true;
  editorError.value = "";
  try {
    const document = await send(
      savedId ? `/documents/${savedId}` : "/documents",
      body,
      savedId ? "PUT" : "POST",
    );
    await refresh();
    if (stillOwnsEditor()) {
      sourceEditing.value = false;
      editorDialog.value.close();
      await openDocument(document.id);
    }
    notice.value = "文本已保存。";
  } catch (error) {
    if (stillOwnsEditor()) {
      editorError.value = message(error);
      if (error.status === 409) editorConflict.value = true;
    }
  } finally {
    editorBusy.value = false;
  }
}
const importDragDepth = ref(0);
const dragHasFiles = (event) =>
  Array.from(event.dataTransfer?.types || []).includes("Files");
function enterImportZone(event) {
  if (!dragHasFiles(event)) return;
  event.preventDefault();
  if (!importBusy.value) importDragDepth.value++;
}
function overImportZone(event) {
  if (!dragHasFiles(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = importBusy.value ? "none" : "copy";
}
function leaveImportZone() {
  importDragDepth.value = Math.max(0, importDragDepth.value - 1);
}
function dropImportFiles(event) {
  if (!dragHasFiles(event)) return;
  event.preventDefault();
  importDragDepth.value = 0;
  datasetDialog.value.open(Array.from(event.dataTransfer.files));
}

const importDialog = ref(null),
  importChoice = ref(null),
  importProgress = ref(null);
const exitDialog = ref(null),
  exitBusy = ref(false),
  exitError = ref(""),
  stopped = ref(false);
function previewCsv(file) {
  const worker = new Worker(new URL("./csvPreview.js", import.meta.url), {
    type: "module",
  });
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) =>
      data.error ? reject(new Error(data.error)) : resolve(data.count);
    worker.onerror = () => reject(new Error("CSV 预览无法读取。"));
    worker.postMessage(file);
  }).finally(() => worker.terminate());
}
async function chooseCsvLimit(file) {
  const count = await previewCsv(file);
  if (!count) return 0;
  importChoice.value = { name: file.name, count, limit: count };
  await nextTick();
  const dialog = importDialog.value;
  dialog.returnValue = "";
  const result = new Promise((resolve) =>
    dialog.addEventListener(
      "close",
      () => {
        resolve(
          dialog.returnValue === "import" ? importChoice.value.limit : null,
        );
      },
      { once: true },
    ),
  );
  dialog.showModal();
  return result;
}
async function uploadFile(file, limit) {
  const form = new FormData(),
    id = createRequestId();
  form.append("file", file);
  form.append("requestId", id);
  if (limit) form.append("limit", String(limit));
  importProgress.value = { name: file.name, completed: 0, total: null };
  const controller = new AbortController();
  let pending = false;
  const poll = setInterval(async () => {
    if (pending) return;
    pending = true;
    try {
      const checkpoint = await request("/imports/" + id, {
        signal: controller.signal,
      });
      if (!controller.signal.aborted && checkpoint)
        importProgress.value = { name: file.name, ...checkpoint };
    } catch {
      /* A progress read can fail independently of the import. */
    } finally {
      pending = false;
    }
  }, 600);
  try {
    const response=await request("/imports", { method: "POST", body: form });
    recentImports.value=[file.name,...recentImports.value].slice(0,5);
    return response;
  } finally {
    clearInterval(poll);
    controller.abort();
    importProgress.value = null;
  }
}
function openExit() {
  exitError.value = "";
  exitDialog.value.showModal();
}
async function stopWorkspace() {
  if (exitBusy.value || !leaveDraft()) return;
  exitBusy.value = true;
  exitError.value = "";
  try {
    await send("/shutdown", { confirm: true });
    exitDialog.value.close();
    stopped.value = true;
    clearInterval(pollTimer);
    window.removeEventListener("beforeunload", beforeUnload);
  } catch (error) {
    exitError.value = message(error);
  } finally {
    exitBusy.value = false;
  }
}
async function importFiles(files) {
  if (!files.length || importBusy.value) return;
  importBusy.value = true;
  actionError.value = "";
  notice.value = "";
  let imported = 0,
    skipped = 0,
    completed = 0;
  const failures = [];
  try {
    for (const file of files) {
      try {
        const limit = /\.csv$/i.test(file.name)
          ? await chooseCsvLimit(file)
          : undefined;
        if (limit === null) continue;
        const source = /\.pdf$/i.test(file.name) ? await (await import("./pdf.js")).extractPdf(file) : file;
        const result = await uploadFile(source, limit);
        imported += result.importedCount;
        skipped += result.skippedCount;
        completed++;
      } catch (error) {
        failures.push(`${file.name}：${message(error)}`);
      }
    }
    if (completed) {
      await refresh();
      notice.value = `已导入 ${imported.toLocaleString()} 份文本${skipped ? `，跳过 ${skipped.toLocaleString()} 个空白单元` : ""}。`;
    }
    if (failures.length) actionError.value = failures.join("；");
  } finally {
    importBusy.value = false;
  }
}
const archiveBusy = ref(false);
async function archiveDocuments(rows) {
  if (archiveBusy.value) return;
  if (!window.confirm('将选中的 ' + rows.length + ' 份文本移入回收站？可以恢复。')) return;
  if (!leaveDraft()) return;
  archiveBusy.value = true;
  try {
    const {count} = await send("/documents/archive-selection", rows.map(({id, rowVersion}) => ({id, rowVersion})));
    archivedBatch.value++;
    if (rows.some(row => row.id === current.value?.id)) current.value = null;
    await refresh();
    notice.value = "已将 " + count + " 份文本移入回收站。";
  } catch (error) {
    actionError.value = error.status === 409 ? "所选文本有变化，整批未删除。请取消选择后重新选择。" : message(error);
    await refresh();
  } finally { archiveBusy.value = false; }
}
function onPurged(id) {
  documentSequence++;
  if(current.value?.id===id) {
    returnCurrent();
    current.value=null;
    editing.value=sourceEditing.value=false;
    if(["workspace","insights"].includes(page.value)) navigate("library");
  }
  refresh();
}
async function archiveDocument(document, archived) {
  if (archiveBusy.value || !leaveDraft()) return;
  archiveBusy.value = true;
  const session = editSession;
  try {
    const updated = await send(`/documents/${document.id}/archive`, {
      rowVersion: document.rowVersion,
      archived,
    });
    if (current.value?.id === document.id && session === editSession) {
      editing.value = false;
      current.value = updated;
    }
    if (archived) removedRow.value = {id: document.id};
    await refresh();
    notice.value = archived ? "文本已归档，可在归档列表恢复。" : "文本已恢复。";
  } catch (error) {
    actionError.value = message(error);
  } finally { archiveBusy.value = false; }
}
const submitRetry = createRetryRecovery(send, request, { viewer, storage: () => window.sessionStorage });
let submitAnnotation;
async function loadRetryPlan() {
  const target = retryTarget.value;
  if (!target) return;
  const sequence = ++retryPlanSequence;
  retryEvidence.value = null;
  retryPlanError.value = "";
  retryPlanBusy.value = true;
  try {
    const evidence = await request("/jobs/" + target.id + "/retry-plan", { cache:"no-store" });
    if (sequence !== retryPlanSequence) return;
    retryEvidence.value = evidence;
    if (!retryPlan.value?.verified) throw new Error("补跑范围与本次文档或任务不符，请重新核对。");
  } catch (error) {
    if (sequence === retryPlanSequence) retryPlanError.value = message(error);
  } finally {
    if (sequence === retryPlanSequence) retryPlanBusy.value = false;
  }
}
function showModel(targets, retryJob = null) {
  if(modelBusy.value) return;
  if (
    current.value &&
    targets.some((item) => item.id === current.value.id) &&
    !canAnnotate.value
  )
    return;
  if (targets.length > 500) {
    actionError.value = "单批最多 500 份文本，请减少选择。";
    return;
  }
  if (editing.value) {
    actionError.value = "请先保存或取消人工草稿。";
    return;
  }
  submitAnnotation = createAnnotationSubmitter(send, request);
  modelTargets.value = targets;
  expandedTargets.value=false;
  retryPlanSequence++;
  retryEvidence.value = null;
  retryPlanBusy.value = false;
  retryPlanError.value = "";
  retryTarget.value = retryJob;
  if (retryJob) {
    Object.assign(retryChoice, makeRetryChoice(retryJob, modelPreferences.value.providers, provider.value));
    void loadRetryPlan();
  }
  modelError.value = "";
  modelDialog.value.showModal();
}
async function startModel() {
  if (modelBusy.value || (retryTarget.value && !retryPlan.value?.verified)) return;
  const mode = dialogMode.value;
  if (!localOnly.value && !modelPreferences.value.providers.some(item => item.id === dialogProvider.value)) {
    modelError.value = "请选择已配置的模型供应商。";
    return;
  }
  const remoteConsent = !localOnly.value && dialogOptions.value.remoteConsent;
  if (!localOnly.value && !remoteConsent) {
    modelError.value = "请先确认这些文本允许发送到所选模型。";
    return;
  }
  if (!retryTarget.value && !selectedTasks.value.length) {
    modelError.value = "请选择至少一项任务。";
    return;
  }
  const tasks = [...new Set(selectedTasks.value.includes("pos") ? ["segmentation",...selectedTasks.value] : selectedTasks.value)];
  const chosenProvider = retryTarget.value && localOnly.value ? undefined
    : mode === "local" ? "local" : dialogProvider.value;
  const repairRequested = remoteConsent && dialogOptions.value.autoRepair;
  modelBusy.value = true;
  modelDialog.value.close();
  submission.value={start:Date.now(),total:modelTargets.value.length,count:0};
  modelError.value = "";
  const failures = [],
    submittedIds = [];
  let unconfirmed = false, recovered = null;
  try {
    for (const document of modelTargets.value) {
      try {
        const input = {
          documentId: document.id, revisionId: document.currentRevisionId,
          tasks, provider: chosenProvider, previousJobId: retryTarget.value?.id,
          autoRepair: repairRequested, mode, remoteConsent,
        };
        if (input.previousJobId) {
          const outcome = await submitRetry(input);
          submittedIds.push(outcome.id);
          if (outcome.recovered) recovered = outcome;
        } else submittedIds.push(await submitAnnotation(input));
      } catch (error) {
        if (error.code === "unconfirmedSubmission") unconfirmed = true;
        failures.push(`${document.title}：${message(error)}`);
      }
      submission.value.count++;
    }
    await refresh();
    if (unconfirmed) {
      if (retryTarget.value) { modelError.value = "未能确认上次补跑是否已受理。下次提交将先核对原编号，不会另建任务。"; return; }
      modelError.value = `已确认 ${submittedIds.length} 个任务。${failures.join("；")} 请先核对任务队列，或在本窗口保持相同选项再次提交，沿用原请求编号。`;
      return;
    }
    if (!submittedIds.length) {
      modelError.value = failures.join("；") || "未提交任务。";
      return;
    }
    if (submittedIds.length === 1 && page.value==="workspace" && current.value?.id===modelTargets.value[0]?.id && !editing.value && !sourceEditing.value) await openCandidate(submittedIds[0]);

    if (recovered) {
      notice.value = `已找回上次补跑（${annotationModeLabels[recovered.mode]}），没有新建任务。`;
      return;
    }
    notice.value = `已提交 ${submittedIds.length} 个任务；完成后请审阅并保存候选。${failures.length ? ` ${failures.length} 个未提交：${failures.join("；")}` : ""}`;
  } catch (error) {
    modelError.value = message(error);
  } finally {
    submission.value=null;
    modelBusy.value = false;
    if(modelError.value && !modelDialog.value.open) modelDialog.value.showModal();
  }
}
const entityReview = computed(() => draftEntityReview(current.value, candidate.value, {
  historical: isHistorical.value,
  canAnnotate: canAnnotate.value,
}));
const localBlockEntities = computed(() => draftFailedBlockEntities(current.value, candidate.value, {
  historical: isHistorical.value,
  canAnnotate: canAnnotate.value,
}));
const modelAssertionDrafts = computed(() => draftModelAssertions(current.value, candidate.value, {
  historical: isHistorical.value,
  canAnnotate: canAnnotate.value,
}));
async function locateBlockEntity(row) {
  if (!localBlockEntities.value.includes(row) || editing.value || saving.value || processing.value) return;
  const range=reviewLocation(displayText.value,row), job=candidate.value?.id;
  if (!range) return;
  beginEditing("ner", {preferSavedSnapshot:true});
  if (!editing.value) return;
  const session=editSession;
  await nextTick();
  if (!editing.value || editSession!==session || candidate.value?.id!==job ||
      !localBlockEntities.value.includes(row)) return;
  selectAnnotationRange(range);
  notice.value = "已定位本地候选。请检查原文和类别，手动添加后才能保存。";
}
function importEntityReview() {
  const review = entityReview.value;
  if (!review || saving.value || processing.value) return;
  if (!editing.value) beginEditing("ner");
  if (!editing.value || draftLayers.value.ner) return;
  remember("ner");
  draftLayers.value.ner = review.rows.map(({ itemText, label, occurrence }) =>
    ({ itemText, label, occurrence }));
  activeLayer.value = "ner";
  notice.value = review.source === "local"
    ? "已带入本地候选，模型未确认，请逐条核对后再保存。"
    : "已带入能定位的实体，请核对类别并补齐遗漏后保存。";
}
// Compare only at save time, not on every keystroke. An unpublished candidate
// remains eligible for explicit review even when its items were not altered.
let savedDraft = null;
function beginEditing(task = "ner", {preferSavedSnapshot=false} = {}) {
  if (!canAnnotate.value) return;
  if (
    sourceEditing.value ||
    processing.value ||
    isHistorical.value ||
    current.value?.archived ||
    saving.value
  )
    return;
  for (const task of Object.keys(extraEditIndices))
    delete extraEditIndices[task];
  pendingExtraForms.clear();
  resetHistory();
  activeLayer.value = task;
  focusedIds.value = [];
  editSession++;
  conflictPending.value = false;
  conflictReviewed.value = true;
  draftBaseSnapshotId.value = current.value.currentSnapshotId;
  const saved = current.value.snapshot;
  const draft = rawFromLayers(preferSavedSnapshot && saved ? saved.layers : visibleLayers.value, displayText.value);
  savedDraft = saved && (preferSavedSnapshot || !candidate.value || candidate.value.id === saved.jobId)
    ? draftSignature(draft) : null;
  draftLayers.value = draft;
  segmentationInput.value = (draftLayers.value.segmentation || [])
    .map((item) => item.itemText)
    .join("\n");
  editing.value = true;
  selection.value = null;
  actionError.value = "";
  allowPartial.value = false;
}
function draftItems(task) {
  const raw = draftLayers.value[task];
  if (!raw) return [];
  if (task === "pos") {
    const tokens = draftItems("segmentation");
    return raw.map((item, index) => ({
      ...tokens[index],
      itemId: `pos-${index}`,
      label: item.label,
    }));
  }
  let cursor = 0;
  const text = Array.from(displayText.value);
  return raw.map((item, index) => {
    let spans = [];
    if (task === "segmentation") {
      while (cursor < text.length && /\s/u.test(text[cursor])) cursor++;
      const end = cursor + Array.from(item.itemText).length;
      if (text.slice(cursor, end).join("") === item.itemText)
        spans = [{ start: cursor, end, surfaceText: item.itemText }];
      cursor = end;
    } else {
      let starts = positions(displayText.value, item.itemText);
      if (task !== "keywords")
        starts = starts.slice(item.occurrence || 0, (item.occurrence || 0) + 1);
      spans = starts.map((start) => ({
        start,
        end: start + Array.from(item.itemText).length,
        surfaceText: item.itemText,
      }));
    }
    const result = { ...item, itemId: `${task}-${index}`, spans };
    const roleItem = (value) => {
      const word = typeof value === "string" ? value : value.itemText;
      let starts = positions(displayText.value, word);
      if (value?.occurrences)
        starts = value.occurrences
          .map((index) => starts[index])
          .filter((start) => start !== undefined);
      return {
        itemText: word,
        spans: starts.map((start) => ({
          start,
          end: start + Array.from(word).length,
          surfaceText: word,
        })),
      };
    };
    if (task === "relations") {
      result.subject = roleItem(item.subject || "");
      result.object = roleItem(item.object || "");
    }
    if (task === "events")
      result.roles = Object.fromEntries(
        Object.entries(item.roles || {}).map(([role, entries]) => [
          role,
          entries.map(roleItem),
        ]),
      );
    return result;
  });
}
const past = ref([]), future = ref([]);
const wordInput = computed(() =>
  (draftLayers.value.segmentation || []).map(item => item.itemText).join("\n"));
const unappliedWords = computed(() =>
  segmentationInput.value.split("\n").filter(Boolean).join("\n") !== wordInput.value);
const historyLocked = computed(() => saving.value || (editing.value && (pendingExtraForms.size > 0 ||
  unappliedWords.value || Object.values(extraEditIndices).some(index => index != null))));
const selectionInfo = computed(() => selection.value && ["ner", "keywords"].includes(activeLayer.value)
  ? selectedItem(displayText.value, selection.value, activeLayer.value,
      chosenLabel.value, draftLayers.value[activeLayer.value])
  : null);

function resetHistory() {
  past.value = [];
  future.value = [];
}
function remember(task) {
  past.value.push(captureEdit(draftLayers.value, task));
  if (past.value.length > 30) past.value.shift();
  future.value = [];
  actionError.value = "";
}
function travelHistory(redo) {
  if (!editing.value || historyLocked.value) return;
  const edit = (redo ? future : past).value.pop();
  if (!edit) return;
  (redo ? past : future).value.push(restoreEdit(draftLayers.value, edit));
  activeLayer.value = edit.task;
  segmentationInput.value = wordInput.value;
  focusedIds.value = [];
  clearSelection();
  actionError.value = "";
  notice.value = (redo ? "已重做" : "已撤销") + taskNames[edit.task] + "修改";
}
const pointMode = ref(true), anchor = ref(null), segmented = ref(false);
const canPick = computed(() => editing.value && !["segmentation", "pos"].includes(activeLayer.value));
const selectionMapForText = computed(() => selectionMap(displayText.value));
const picked = computed(() => canPick.value && pointMode.value
  ? (anchor.value == null ? selection.value : selectionMapForText.value.character(anchor.value)) : null);
const edges = [
  ["start", -1, "向左扩展开头"], ["start", 1, "向右收缩开头"],
  ["end", -1, "向左收缩结尾"], ["end", 1, "向右扩展结尾"],
];
function pickCharacter(index) {
  if (!canPick.value || saving.value) return;
  if (anchor.value == null) {
    clearSelection();
    focusedIds.value = [];
    anchor.value = index;
  } else {
    const value = selectionMapForText.value.between(anchor.value, index);
    if (value) selectAnnotationRange(value);
    else clearSelection();
  }
}
function adjustSelection(edge, step) {
  const next = selectionMapForText.value.adjust(selection.value, edge, step);
  window.getSelection()?.removeAllRanges();
  if (next) selectAnnotationRange(next);
}
function applyEntity(label) {
  chosenLabel.value = label;
  useSelection();
}
watch([editing, activeLayer, displayRevisionId], () => { anchor.value = null; });
watch(displayRevisionId, () => { segmented.value = false; });
watch(selection, value => {
  if (!value || !editing.value) return;
  nextTick(() => document.querySelector(".studio-dock")?.scrollIntoView({ block: "nearest" }));
});
function clearSelection() {
  anchor.value = null;
  selection.value = null;
  searchRange.value = null;
  searchText.value = "";
  window.getSelection()?.removeAllRanges();
}
const searchText = ref(""), searchRange = ref(null);
const hits = computed(() => searchText.value.trim() ? positions(displayText.value, searchText.value) : []);
function locateMatch(index = 0) {
  const start = hits.value[index];
  if (start == null) return;
  const range = { start, end: start + Array.from(searchText.value).length, text: searchText.value };
  selectAnnotationRange(range);
  searchRange.value = range;
  revealAnnotation(activeLayer.value, null, start);
}
watch(searchText, () => {
  if (searchRange.value) selection.value = null;
  searchRange.value = null;
});
watch(editing, () => { searchText.value = ""; searchRange.value = null; });
watch(activeLayer, (task, previous) => {
  if (editing.value) inspectLayer(task);
  // The compact selector can change the meaning of the current range.
  const quick = ["ner", "keywords"];
  if (!quick.includes(previous) || !quick.includes(task)) clearSelection();
});
function relabel(item,label){
  if(historyLocked.value || isHistorical.value || !canAnnotate.value || processing.value)return
  if(!combinedItems.value.some(i=>i.task===item.task&&i.itemId===item.itemId))return
  if(!editing.value)beginEditing(item.task)
  if(!editing.value)return
  const index=draftItems(item.task).findIndex(i=>i.label===item.label && i.spans.some(s=>s.start===item.spans[0].start && s.end===item.spans[0].end))
  if(index<0){actionError.value="条目已变化，请重新选择";return}
  changeLabel(item.task,index,label)
}
function changeLabel(task, index, label) {
  const item = draftLayers.value[task][index];
  if (task === "ner" && draftLayers.value.ner.some((other, i) => i !== index &&
      other.itemText === item.itemText && other.occurrence === item.occurrence && other.label === label)) {
    actionError.value = "同一位置已有该实体标签。";
    return;
  }
  remember(task);
  item.label = label;
}
function cancelDraft() {
  if (saving.value || !leaveDraft()) return;
  editing.value = false;
  conflictPending.value = false;
  conflictReviewed.value = true;
  clearSelection();
  focusedIds.value = [];
  actionError.value = "";
}
function useSelection() {
  const item = selectionInfo.value?.item;
  if (!item || saving.value) return;
  rowQuery.value = "";
  const task = activeLayer.value;
  remember(task);
  (draftLayers.value[task] ??= []).push(item);
  if (!enabledLayers.value.includes(task)) inspectLayer(task);
  clearSelection();
  notice.value = "已添加" + taskNames[task];
}
function applySegmentation() {
  const { words, error } = parseWords(displayText.value, segmentationInput.value);
  if (error) {
    actionError.value = error;
    return;
  }
  const normalized = words.map(item => item.itemText).join("\n");
  actionError.value = "";
  segmentationInput.value = normalized;
  if (normalized === wordInput.value) return;
  remember("segmentation");
  draftLayers.value.segmentation = words;
  delete draftLayers.value.pos;
  notice.value = "已更新分词草稿；词性依赖已清除，可按新分词重新填写。";
}
function createPos() {
  remember("pos");
  draftLayers.value.pos = (draftLayers.value.segmentation || []).map(
    (item, tokenIndex) => ({ tokenIndex, label: "" }),
  );
}
async function saveAnnotation(automatic = false) {
  if (!current.value || primarySave.value.kind !== (automatic ? "candidate" : "manual")) return;
  if (!automatic && (anchor.value !== null || (selection.value && ["ner","keywords"].includes(activeLayer.value)))) {
    actionError.value = "当前选区尚未添加。请先添加标注或取消选区。";
    return;
  }
  if (!automatic && pendingExtraForms.size) {
    activeLayer.value = [...pendingExtraForms][0];
    actionError.value = `请先应用或取消未完成的条目编辑：${[...pendingExtraForms].map((task) => taskNames[task]).join("、")}。`;
    return;
  }
  if (!automatic && unappliedWords.value) {
    activeLayer.value = "segmentation";
    actionError.value = "分词输入尚未应用，请先应用分词或还原输入。";
    return;
  }
  if (!automatic && draftLayers.value.pos?.some(item => !item.label)) {
    actionError.value = "请补全词性，或撤销建立词性的操作。";
    activeLayer.value = "pos";
    return;
  }
  if (!conflictReviewed.value) {
    actionError.value = "请先核对最新原文及各层草稿，再确认保存。";
    return;
  }
  if (!automatic && savedDraft !== null && draftSignature(draftLayers.value) === savedDraft) {
    notice.value = alreadySaved;
    return;
  }
  const count = automatic ? completedLayers.value : draftLayerCount.value;
  if (count < Object.keys(taskNames).length && !allowPartial.value) {
    if (!window.confirm(`本次有 ${count} 个有效图层。仅保存这些图层为新快照？已有版本仍可在历史中查看。`)) return;
    allowPartial.value = true;
  }
  actionError.value = "";
  const id = current.value.id,
    session = editSession,
    revisionId = current.value.currentRevisionId;
  const savedTitle = current.value.title;
  const origin = { documentSequence, historySequence, editorSession };
  const ownsSave = () => current.value?.id === id && current.value.currentRevisionId === revisionId &&
    editSession === session && documentSequence === origin.documentSequence &&
    historySequence === origin.historySequence && editorSession === origin.editorSession &&
    page.value === "workspace";
  savingDocumentIds.add(id);
  try {
    const body = {
      rowVersion: current.value.rowVersion,
      revisionId: current.value.currentRevisionId,
      allowPartial: allowPartial.value,
    };
    if (automatic) body.candidateId = candidate.value.id;
    else {
      body.layers = draftLayers.value;
      body.baseSnapshotId = draftBaseSnapshotId.value;
      if (candidate.value) body.candidateJobId = candidate.value.id;
    }
    const published = await send(`/documents/${id}/snapshots`, body);
    const confirmed = published?.id === id && published.revision?.id === revisionId &&
      published.currentRevisionId === revisionId && published.currentSnapshotId &&
      published.currentSnapshotId === published.snapshot?.id;
    // Use the server's complete receipt while independently reading the durable
    // version back. A failed read must never turn a committed POST into a retry.
    let owner = null;
    if (ownsSave() && confirmed) {
      displayDocument(published);
      owner = historyView();
    }
    await refresh();
    if (owner && sameHistoryView(owner, historyView())) {
      try {
        const fresh = await request(`/documents/${id}`);
        if (sameHistoryView(owner, historyView())) {
          if (fresh.id === id && fresh.currentRevisionId === revisionId &&
              fresh.currentSnapshotId === published.currentSnapshotId &&
              fresh.snapshot?.id === published.currentSnapshotId) current.value = fresh;
          else actionError.value = "快照已保存，但当前版本有变化。请重新打开文本核对。";
        }
      } catch {
        if (sameHistoryView(owner, historyView()))
          actionError.value = "快照已保存，暂时无法重新读取。请稍后重新打开文本核对。";
      }
    } else if (!confirmed && ownsSave()) {
      editing.value = false;
      await openDocument(id, false);
    }
    notice.value = `“${savedTitle}”快照已保存。`;
  } catch (error) {
    if (ownsSave()) {
      conflictPending.value = error.status === 409 && error.code !== "partialConfirmationRequired";
      actionError.value = conflictPending.value ? "" : message(error);
    }
  } finally {
    savingDocumentIds.delete(id);
  }
}
function historyView() {
  if (page.value !== "workspace" || !current.value || editing.value || sourceEditing.value) return null;
  return { documentId: current.value.id, documentSequence, editSession, editorSession, historySequence };
}
async function viewHistory(snapshotId) {
  if (!leaveDraft()) return;
  editing.value = false;
  sourceEditing.value = false;
  editorSession++;
  extraEditIndex.value = null;
  historySequence++;
  const owner = historyView();
  if (!owner) return;
  try {
    const result = await request(`/documents/${owner.documentId}/snapshots/${snapshotId}`);
    if (!sameHistoryView(owner, historyView())) return;
    if (result.id !== snapshotId || result.documentId !== owner.documentId)
      throw new Error("快照与当前文档不匹配，请重新打开。");
    historicalSnapshot.value = result;
    candidate.value = null;
  } catch (error) {
    if (sameHistoryView(owner, historyView())) actionError.value = message(error);
  }
}
async function reloadKeepingDraft() {
  const id = current.value?.id,
    session = editSession;
  if (!id) return;
  try {
    const fresh = await request(`/documents/${id}`);
    if (current.value?.id !== id || session !== editSession) return;
    const changed = fresh.currentRevisionId !== current.value.currentRevisionId;
    savedDraft = fresh.snapshot
      ? draftSignature(rawFromLayers(fresh.snapshot.layers, fresh.revision.textBody))
      : null;
    current.value = fresh;
    actionError.value = "";
    conflictPending.value = false;
    if (changed) {
      resetHistory();
      candidate.value = null;
      historicalSnapshot.value = null;
      selection.value = null;
      draftBaseSnapshotId.value = null;
      conflictReviewed.value = false;
    }
    notice.value = changed
      ? "已载入最新原文，人工草稿仍保留。请逐层核对区间、分词与词性，再确认保存。"
      : "已载入最新保存版本，人工草稿仍保留；核对后可再次保存。";
  } catch (error) {
    actionError.value = message(error);
  }
}
async function reloadTextVersion() {
  const id = editor.id,
    session = editorSession;
  try {
    const fresh = await request(`/documents/${id}`);
    if (
      editor.id !== id ||
      editorSession !== session ||
      (!editorDialog.value.open && !sourceEditing.value)
    )
      return;
    editor.rowVersion = fresh.rowVersion;
    editor.originalTitle = fresh.title;
    editor.originalText = fresh.revision.textBody;
    editorLatest.value = fresh;
    editorConflict.value = false;
    editorError.value =
      "已更新保存版本号，本地输入仍保留。请对照下面的最新原文，合并后再保存。";
  } catch (error) {
    editorError.value = message(error);
  }
}
function viewRevision(revision) {
  if (!leaveDraft()) return;
  if (revision.documentId !== current.value?.id) return;
  historySequence++;
  editing.value = false;
  sourceEditing.value = false;
  editorSession++;
  extraEditIndex.value = null;
  candidate.value = null;
  historicalSnapshot.value = {
    id: null,
    revisionId: revision.id,
    revision,
    layers: {},
  };
}
function returnCurrent() {
  historySequence++;
  historicalSnapshot.value = null;
  conflictPending.value = false;
  candidate.value = null;
}
let pollingJobs = false;
let pollCount = 0;
async function pollJobs() {
  if (pollingJobs || refreshBusy.value || document.hidden) return;
  pollingJobs = true;
  try {
    if (!runningJobs.value.length && !processing.value) return;
    const publishJobs = beginJobRead();
    const ids = runningJobs.value.map(job => job.id);
    // Keep occasional full reads for tasks submitted by other team members.
    if (ids.length && ids.length <= 50 && ++pollCount % 12) {
      const changes = await request("/jobs?ids=" + ids.join(","));
      const updates = new Map(changes.map(row => [row.id, row]));
      if (updates.size === ids.length && changes.some(activeJob))
        publishJobs(jobs.value.map(job => updates.get(job.id) || job));
      else publishJobs(await request("/jobs"));
    } else publishJobs(await request("/jobs"));
    if (
      candidate.value &&
      ["queued", "running"].includes(candidate.value.state)
    ) {
      const id = candidate.value.id,
        updated = await request(`/jobs/${id}`);
      if (candidate.value?.id === id && !editing.value)
        candidate.value = updated;
    }
  } catch {
    /* Existing results stay visible; an explicit refresh reports connection errors. */
  } finally {
    pollingJobs = false;
  }
}
function beforeUnload(event) {
  if (editing.value || sourceEditing.value || editorDialog.value?.open) {
    event.preventDefault();
    event.returnValue = "";
  }
}
onMounted(async () => {
  const restore = window.history.state?.workspace;
  const sequence = documentSequence;
  loadModelPreferences();
  await refresh(props.initialWorkspace);
  if (restore?.id && restore.viewer === viewer && sequence === documentSequence &&
      page.value === "dashboard" && /^[a-f0-9-]{36}$/i.test(restore.id))
    await openDocument(restore.id, true, restore.jobId);
  pollTimer = setInterval(pollJobs, 1000);
  window.addEventListener("beforeunload", beforeUnload);
});
onUnmounted(() => {
  clearInterval(pollTimer);
  window.removeEventListener("beforeunload", beforeUnload);
});

const updates = ref(null);
function exploreUpdate(destination) {
  if (["metrics", "erd"].includes(destination)) {
    location.assign("/developer?view=" + destination);
    return;
  }
  if (destination === "appearance") {
    settingsTab.value = "appearance";
    openSettings();
  } else navigate(destination);
}
const settingsOpen = ref(false);
const sourceEditing = ref(false),
  settingsDialog = ref(null),
  settingsTab = ref("general"),
  settingsError = ref(""),
  settingsBusy = ref(false),
  settingsLoading = ref(false);
const overlayTasks = [
  "segmentation",
  "keywords",
  "pos",
  "ner",
  "paragraphs",
  "errors",
];
const enabledLayers = ref(["ner"]);
function inspectLayer(task) {
  activeLayer.value = task;
  enabledLayers.value = [task];
  hiddenTags.value = [];
}
const defaultPreferences = {
  fontFamily: "system-ui, sans-serif",
  fontSize: 19,
  lineHeight: 2.1,
  compact: false,
  reduceMotion: false,
  taskNotifications: true,
  paper: "white",
};
function readPreferences() {
  try {
    return {
      ...defaultPreferences,
      ...JSON.parse(localStorage.getItem("semanote.preferences") || "{}"),
    };
  } catch {
    return { ...defaultPreferences };
  }
}
const preferences = reactive(readPreferences());
watch(jobs, (next, previous) => {
  if (!preferences.taskNotifications || !previous?.length) return;
  const activeIds = new Set(previous.filter(activeJob).map(job => job.id));
  const finished = next.filter(job => activeIds.has(job.id) && !activeJob(job));
  if (finished.length)
    notice.value = finished.length + " 个标注任务已结束，请查看队列中的结果";
});
const modelPreferences = ref({ provider: "aliyun", providers: [] });
const modelSettingsDraft = ref({ provider: "aliyun", providers: [] });
let settingsSequence = 0;
const writableSettings=ref(false);
watch(
  preferences,
  (value) => {
    try {
      localStorage.setItem("semanote.preferences", JSON.stringify(value));
    } catch {}
    document.documentElement.dataset.motion = value.reduceMotion
      ? "reduced"
      : "full";
  },
  { deep: true, immediate: true },
);
const combinedItems = computed(() =>
  enabledLayers.value.filter(task => task !== "paragraphs").flatMap((task) =>
    (insightLayers.value[task]?.result?.items || [])
      .filter((item) => item?.spans?.length && !hiddenTags.value.includes(task+":"+item.label))
      .map((item) => ({ ...item, task })),
  ),
);
const processing = computed(
  () =>
    candidate.value && ["queued", "running"].includes(candidate.value.state),
);
const draftLayerCount = computed(() => Object.keys(draftLayers.value).length);
const completedLayers = computed(
  () =>
    Object.values(visibleLayers.value).filter(
      (layer) => layer.status === "success",
    ).length,
);
const failureHints = {
  conflictingSemanticFields: "模型返回了互不一致或无法核对的语义分类",
  conflictingQuoteRoles: "引用分句与所报主体、客体的方向相反",
  ambiguousRole: "角色在原文中有多处，需明确位置",
  invalidOccurrence: "同一词面出现多次，位置无法确定",
  invalidItem: "返回的条目格式不符",
  invalidEntityShape: "实体编号格式不符",
  invalidEntityReference: "找不到对应候选编号",
  conflictingEntityReference: "编号与原文位置冲突",
  ambiguousEntityReference: "数字词面与候选编号有歧义",
  sourceMismatch: "返回的词面与原文不一致",
  invalidLabel: "返回了不支持的标签",
  invalidEvidenceReference: "证据编号超出范围或重复",
  incompleteSentenceLabels: "句子或分句未标全",
  invalidPos: "词性不在允许的标签中",
  invalidSentenceIndex: "句子编号与原文不符",
  missingLayer: "模型未返回该图层，可单独补标",
  providerRateLimited: "供应商限流，已暂停后续请求",
  providerAuthentication: "供应商认证未通过，请先核对配置",
  tokenMismatch: "分词与原文不一致",
};
const failedLayers = computed(() => Object.entries(candidate.value?.response?.layers || {})
  .filter(([, layer]) => layer.status === "failed")
  .map(([task, layer]) => {
    const modelPosReason = task === "pos" ? modelPosFailureReason(current.value, candidate.value, isHistorical.value) : null;
    if (modelPosReason !== null) return { task, reason: modelPosReason };
    if (isLocalNoEvidence(layer)) return { task, reason: localNoEvidenceReason(task) };
    const counts = Object.entries(layer.error?.issues || {}).map(([code, count]) =>
      (failureHints[code] || "未通过校验") + " " + count + " 条");
    return { task, reason: counts.join("，") || failureHints[layer.error?.code] || layer.error?.message || "校验失败" };
  }));
const effectiveTasks = computed(() => effectiveAnnotationTasks(candidate.value));
const retryPlan = computed(() => annotationRetryPlan(retryTarget.value, modelPreferences.value.providers, retryChoice, retryEvidence.value));
const settledLayers = computed(
  () =>
    effectiveTasks.value.filter((task) =>
      ["success", "failed"].includes(visibleLayers.value[task]?.status),
    ).length,
);
const entityComparison = computed(() => canAnnotate.value && !processing.value
  ? hybridLocalEntityComparison(current.value, candidate.value) : null);
const fallbackNote = computed(() => hybridFallbackSummary(candidate.value));
const executionNote = computed(() => {
  const job = candidate.value;
  if (!processing.value) return executionSummary(job?.response?.execution);
  const p = job?.progress;
  return p?.totalChunks ? `已处理 ${p.completedChunks || 0}/${p.totalChunks} 块 · 远程 ${p.networkCalls || 0} 次 · 本地复用 ${p.localCacheHits || 0} 块` : "";
});
const totalLayers = computed(
  () => effectiveTasks.value.length || Object.keys(taskNames).length,
);
const insightLayers = computed(() =>
  editing.value
    ? Object.fromEntries(
        Object.keys(draftLayers.value).map((task) => [
          task,
          { status: "success", result: { items: draftItems(task) } },
        ]),
      )
    : visibleLayers.value,
);
// 视觉换行只由 paragraphs 层决定：段落边界即原文强边界（换行/句末）。
// semantic 是弱边界，只在段落内部做片段高亮（.mark-semantic），不能再并入换行，
// 否则有语义层时句子会被硬切成半行。
const visualBreaks = computed(() =>
  segmented.value ? paragraphBreaks(insightLayers.value, ["paragraphs"]) : [],
);
function revealAnnotation(task, itemId, start = null) {
  const documentId = current.value?.id;
  if (
    itemId &&
    overlayTasks.includes(task) &&
    !enabledLayers.value.includes(task)
  )
    enabledLayers.value = [task];
  nextTick(() => {
    if (
      current.value?.id !== documentId ||
      (itemId && !focusedIds.value.includes(itemId))
    )
      return;
    document
      .querySelector(
        start !== null
          ? `.annotation-canvas [data-start="${start}"]`
          : itemId
            ? ".annotation-canvas .focused-text"
            : ["relations", "events"].includes(task)
              ? ".evidence-explorer"
              : ["paragraphs", "semantic"].includes(task)
                ? ".annotation-canvas"
                : ".annotation-inspector",
      )
      ?.scrollIntoView({
        block: "center",
        behavior:
          preferences.reduceMotion ||
          matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "instant"
            : "smooth",
      });
  });
}
const sourceEvidence = computed(() => {
  if (overlayTasks.includes(activeLayer.value) && activeLayer.value !== "paragraphs") return null;
  return insightLayers.value[activeLayer.value]?.result?.items?.find((item) =>
    focusedIds.value.includes(item.itemId),
  )?.spans?.[0];
});
function focusInsight({ task, itemId, locateSource = false, focusStart = null }) {
  searchRange.value = null;
  if (["relations", "events"].includes(task) && !locateSource) {
    graphFocus.value = { task, itemId };
    activeLayer.value = task;
    focusedIds.value = [];
    revealAnnotation(task, null);
    return;
  }
  const target=insightLayers.value[task]?.result?.items?.find(item=>item.itemId===itemId);
  if(target) hiddenTags.value=hiddenTags.value.filter(key=>key!==task+":"+target.label);
  activeLayer.value = task;
  focusedIds.value = itemId ? [itemId] : [];
  revealAnnotation(task, itemId, focusStart ?? sourceEvidence.value?.start ?? null);
}
function focusInspector(item) {
  if (focusedIds.value.includes(item.itemId) && item.focusStart === undefined) {
    focusedIds.value = [];
    return;
  }
  focusedIds.value = [item.itemId];
  revealAnnotation(activeLayer.value, item.itemId, item.focusStart ?? null);
}
function addExtra(item) {
  remember(activeLayer.value);
  if (!draftLayers.value[activeLayer.value])
    draftLayers.value[activeLayer.value] = [];
  if (extraEditIndex.value === null)
    draftLayers.value[activeLayer.value].push(item);
  else
    draftLayers.value[activeLayer.value].splice(extraEditIndex.value, 1, item);
  extraEditIndex.value = null;
  clearSelection();
}
function canReplaceExtraForm() {
  if (!pendingExtraForms.has(activeLayer.value)) return true;
  actionError.value =
    "请先更新、添加或取消当前条目编辑，再切换编辑对象或移除标注。";
  return false;
}
function editExtra(index) {
  if (canReplaceExtraForm()) extraEditIndex.value = index;
}
function removeExtra(index) {
  if (!canReplaceExtraForm()) return;
  remember(activeLayer.value);
  draftLayers.value[activeLayer.value].splice(index, 1);
  extraEditIndex.value = null;
  focusedIds.value = [];
}

function focusAnnotations(ids) {
  if (editing.value && (selection.value || pendingExtraForms.size || unappliedWords.value)) return;
  const match =
    combinedItems.value.find(
      (item) => item.task === activeLayer.value && ids.includes(item.itemId),
    ) || (!editing.value && combinedItems.value.find((item) => ids.includes(item.itemId)));
  if (match) {
    rowQuery.value = "";
    activeLayer.value = match.task;
    focusedIds.value = focusedIds.value[0] === match.itemId ? [] : [match.itemId];
  } else focusedIds.value = [];
}
function pendingExtra({ task, dirty }) {
  if (dirty) pendingExtraForms.add(task);
  else pendingExtraForms.delete(task);
}
function selectAnnotationRange(range) {
  anchor.value = null;
  searchRange.value = null;
  focusedIds.value = [];
  if (!["segmentation", "pos"].includes(activeLayer.value))
    selection.value = range;
}
function startSourceEditing() {
  if (editing.value || saving.value || editorBusy.value || archiveBusy.value ||
      current.value?.permissions?.editSource === false || isHistorical.value || current.value?.archived) return;
  editorSession++;
  const document = current.value;
  Object.assign(editor, {
    id: document.id,
    rowVersion: document.rowVersion,
    title: document.title,
    text: document.revision.textBody,
    originalTitle: document.title,
    originalText: document.revision.textBody,
  });
  editorError.value = "";
  editorLatest.value = null;
  editorConflict.value = false;
  sourceEditing.value = true;
}
function cancelSourceEditing() {
  if (editorBusy.value) return;
  if (
    sourceDraftChanged(editor) &&
    !window.confirm("放弃尚未保存的标题或原文修改？")
  )
    return;
  sourceEditing.value = false;
  editorSession++;
}
async function loadModelPreferences() {
  const initialProvider = provider.value;
  try {
    const available = await request("/models");
    if (modelPreferences.value.providers.length || provider.value !== initialProvider) return;
    modelPreferences.value = available;
    provider.value = modelPreferences.value.provider;
  } catch {}
}
async function openSettings() {
  writableSettings.value=false;
  const sequence = ++settingsSequence;
  settingsError.value = "";
  settingsSearch.value = "";
  settingsOpen.value = true;
  settingsDialog.value.showModal();
  settingsLoading.value = true;
  try {
    const value = await request("/settings/model");
    if (sequence !== settingsSequence) return;
    modelPreferences.value = value;
    writableSettings.value=true;
    persisted=JSON.stringify(value);
    modelSettingsDraft.value = structuredClone(value);
    if (!value.providers.some(item => item.id === provider.value)) provider.value = value.provider;
  } catch (error) {
    if (sequence === settingsSequence) settingsError.value = message(error);
  } finally {
    if (sequence === settingsSequence) settingsLoading.value = false;
  }
}
let settingsTimer, persisted="";
function scheduleSettings(){
  clearTimeout(settingsTimer);
  if (writableSettings.value && !settingsLoading.value && JSON.stringify(modelSettingsDraft.value)!==persisted)
    settingsTimer=setTimeout(saveSettings,800);
}
watch(modelSettingsDraft,scheduleSettings,{deep:true});
async function saveSettings() {
  clearTimeout(settingsTimer);
  if (!writableSettings.value || settingsLoading.value || settingsBusy.value) return;
  const payload=JSON.stringify(modelSettingsDraft.value);
  if(payload===persisted) return;
  settingsBusy.value=true;
  settingsError.value="";
  try {
    const result=await send("/settings/model",JSON.parse(payload),"PUT");
    modelPreferences.value=result;
    persisted=JSON.stringify(result);
    provider.value=result.provider;
    if(JSON.stringify(modelSettingsDraft.value)===payload) modelSettingsDraft.value=structuredClone(result);
    else scheduleSettings();
  } catch(error) { settingsError.value=message(error); }
  finally { settingsBusy.value=false; }
}
async function closeSettings(){
  if(settingsBusy.value) return;
  if(!settingsLoading.value) await saveSettings();
  if(!writableSettings.value || !settingsError.value || settingsLoading.value || JSON.stringify(modelSettingsDraft.value)===persisted){
    settingsSequence++;
    writableSettings.value=false;
    settingsDialog.value.close();
  } else if(window.confirm("设置未保存。放弃修改并关闭？")) {
    clearTimeout(settingsTimer);
    writableSettings.value=false;
    settingsDialog.value.close();
  }
}
async function locateSaved(target) {
  if(page.value==="insights"){
    candidate.value=null;
    navigate("workspace");
    await nextTick();
    focusInsight(target);
  }
}
const exportBase = computed(() => {
  // Never substitute the current snapshot for a historical text without one.
  const snapshot = historicalSnapshot.value?.id || (!isHistorical.value && current.value?.currentSnapshotId);
  return snapshot ? `/api/v1/documents/${current.value.id}/exports/${snapshot}` : "";
});
const primarySave = computed(() => saveAction({
  document: current.value,
  historical: isHistorical.value,
  sourceEditing: sourceEditing.value,
  sourceConflict: editorConflict.value,
  editing: editing.value,
  draftCount: draftLayerCount.value,
  conflictReviewed: conflictReviewed.value && !conflictPending.value,
  candidate: candidate.value,
  completedLayers: completedLayers.value,
  busy: saving.value || (sourceEditing.value && editorBusy.value),
}));
const candidateLink = computed(() =>
  !candidate.value && !editing.value && !sourceEditing.value &&
  !isHistorical.value && !current.value?.archived && availableJob.value,
);
function saveCurrent() {
  const action = primarySave.value;
  if (action.kind === "notice") {
    notice.value = action.text;
    return;
  }
  if (action.kind === "source") return saveText();
  return saveAnnotation(action.kind === "candidate");
}
function discardChanges() {
  if (saving.value || editorBusy.value) return;
  if (sourceEditing.value) return cancelSourceEditing();
  if (editing.value) return cancelDraft();
  if (candidate.value) return returnCurrent();
  notice.value = "没有需要放弃的修改。";
}
</script>

<template>
  <div
    v-if="!stopped"
    class="workspace-app"
    :class="{ 'compact-mode': preferences.compact }"
  >
    <ToastStack :notice="notice" @received="notice = ''" />
    <UpdatesDialog ref="updates" :ready="!loading && !loadError" @explore="exploreUpdate"/>
    <TopNavigation
      v-model:provider="provider"
      :providers="modelPreferences.providers"
      @create="datasetDialog.open()"
      @configure="settingsTab = 'model'; openSettings()"
      :page="page"
      :documents="documents"
      :current-id="current?.id"
      :jobs="jobs"
      @open="openDocument"
      @archive="archiveDocument"
      @rename="async id => { if (await openDocument(id)) openEditor(current); }"
      :active-count="activeCount"
      :running-count="runningJobs.length"
      :has-document="page==='library' ? Boolean(preview) : Boolean(current)" :current-job="candidate" :progress="importProgress" :importing="importBusy"
      @navigate="navigate"
      @settings="openSettings"
      @updates="updates.show()"
      :submission="submission" :recent-imports="recentImports" @exit="sessionUser?.authEnabled ? switchAccount() : openExit()"
    />
    <div class="app-layout">
      <main
        class="main-content"
        :class="{ 'workspace-content': page === 'workspace' }"
      >
        <Transition name="page" mode="out-in" appear
          ><div :key="page" class="page-content">
            <CollaborationView
              v-if="page === 'collaboration' || page === 'users'" :manage="page === 'users'"
              @open-document="(id) => openDocument(id)"
              @open-snapshot="openSubmittedSnapshot"
              @open-queue="navigate('jobs')"
              @manage-documents="navigate('library')"
            />
            <div v-if="loadError" role="alert" class="feedback error-feedback">
              <span>{{ loadError }}</span
              ><button class="text-action" @click="refresh">重新连接</button>
            </div>
            <div v-if="page === 'workspace' && conflictPending && (editing || candidate)" class="feedback" role="alert">
              <span>{{ editing ? "检测到其他页面的修改，草稿已保留。" : "文本已更新，请先载入最新版本再选择候选。" }}</span
              ><button class="text-action" @click="editing ? reloadKeepingDraft() : openDocument(current.id)">
                载入最新版本
              </button>
            </div>
            <div
              v-if="actionError"
              role="alert"
              class="feedback error-feedback"
            >
              <span>{{ actionError }}</span
              ><button class="text-action" @click="actionError = ''">
                关闭
              </button>
            </div>

            <Skeleton v-if="loading" :layout="page"/>
            <div v-else-if="loadError && !meta" class="empty-state">
              <h2>暂时无法读取工作空间</h2>
              <p>请检查服务连接后重试。</p>
            </div>
            <DashboardView
              v-else-if="page === 'dashboard'"
              :documents="documents"
              :jobs="jobs"
              :statistics="statistics"
              @navigate="navigate"
              @open="openDocument"
              @create="openEditor()"
            />
            <div
              v-else-if="page === 'library'"
              class="library-import-zone"
              :class="{ 'is-file-over': importDragDepth > 0 }"
              @dragenter="enterImportZone"
              @dragover="overImportZone"
              @dragleave="leaveImportZone"
              @drop="dropImportFiles"
            >

              <TextLibrary @purged="onPurged" @notice="notice=$event" @select="selectPreview"
                :jobs="jobs"
                :pending-count="Math.max(0, activeCount - (statistics?.savedCount || 0))"
                :archived-batch="archivedBatch" :removed-row="removedRow"
                :documents="documents"
                :busy="importBusy || archiveBusy"
                @open="openDocument"
                @create="openEditor()"
                @import="datasetDialog.open()"
                @archive="archiveDocument"
                @bulk-archive="archiveDocuments"
                @batch="showModel"
              />
            </div>
            <TextInsights @locate="locateSaved" v-else-if="page==='insights' && current" :doc="reportDocument" :initial-task="reportTask" @back="navigate('workspace')"/>
            <template v-else-if="page === 'workspace' && current">
              <section class="workspace-heading studio-heading">
                <div>
                  <button
                    class="text-action caption"
                    @click="navigate('library')"
                  >
                    ← 文本库
                  </button>
                  <h1>{{ current.title }}</h1>
                  <div class="workspace-meta">
                    <span class="quiet-badge">{{ currentState }}</span
                    ><span>{{ Array.from(displayText).length }} 字符</span
                    ><span>修订 {{ displayRevisionNumber }}</span>
                  </div>
                </div>
                <div class="button-row">
                  <HoverCard :key="current.id" center label="版本历史">
                    <h2>更改历史</h2>
                    <button v-if="isHistorical" class="text-action" @click="returnCurrent">回到当前版本</button>
                    <button v-else-if="candidateLink" class="revision-entry" @click="openCandidate(candidateLink.id)">查看自动候选 <small class="draft-pill">{{activeJob(candidateLink) ? stateNames[candidateLink.state] : "待保存"}}</small></button>
                    <DocumentHistory :document-id="current.id" external-preview @revision="viewRevision" @snapshot="viewHistory" />
                  </HoverCard>

                  <button
                    v-if="!current.archived && canAnnotate && !editing && !sourceEditing"
                    class="btn btn-primary"
                    :disabled="saving || editing || sourceEditing || processing || isHistorical"
                    @click="showModel([current])"
                  >
                    <AppIcon name="play" />{{
                      processing ? "正在标注" : "自动标注"
                    }}
                  </button>
                </div>
              </section>
              <div v-if="current.archived" class="feedback">
                <span>文本已归档</span
                ><button
                  class="text-action"
                  @click="archiveDocument(current, false)"
                >
                  恢复文本
                </button>
              </div>


              <p v-if="fallbackNote && !editing && !sourceEditing && !isHistorical" class="candidate-recovery mb-0">
                本次改用本地标注：{{ fallbackNote }}。
              </p>
              <details v-if="entityComparison && !editing && !sourceEditing && !isHistorical"
                       class="candidate-recovery layer-failures" :key="candidate.id">
                <summary>核对命名实体：模型结果未覆盖 {{ entityComparison.count }} 处本地候选</summary>
                <p class="caption">本地候选也可能有误。这里只供核对，不会添加到标注结果。</p>
                <ul class="mb-0">
                  <li v-for="row in entityComparison.rows" :key="[row.start,row.end,row.label].join(':')">
                    {{ row.itemText }} · {{ entityNames[row.label] || row.label }} · 原文第 {{ row.start + 1 }}–{{ row.end }} 个字符
                  </li>
                </ul>
                <p v-if="entityComparison.count > entityComparison.rows.length" class="caption mb-0">
                  仅显示前 {{ entityComparison.rows.length }} 处。
                </p>
              </details>
              <section v-if="candidate && !editing && !sourceEditing && !processing && candidate.state!=='success'" class="candidate-recovery">
                <p v-if="entityReview" class="caption mt-2 mb-0">
                  <span v-if="entityReview.retainedFromPreviousAttempt">
                    本次重试未得出新候选，保留重试前的 {{ entityReview.rows.length }} 条实体候选，仍需核对。
                  </span>
                  <span v-else-if="entityReview.source === 'local'">
                    模型返回的实体均未通过校验。本地有 {{ entityReview.rows.length }} 条候选，需逐条核对。
                  </span>
                  <span v-else>命名实体未标全，已定位 {{ entityReview.rows.length }} 条。<span
                    v-if="entityReview.rejected">另有 {{ entityReview.rejected }} 条未通过校验。</span></span>
                  <button type="button" class="text-action" @click="importEntityReview">带入草稿并补标</button>
                </p>
                <details v-if="localBlockEntities.length" class="layer-failures">
                  <summary>未完成分块的本地候选（{{ localBlockEntities.length }} 条，待核对）</summary>
                  <p class="caption">仅定位原文，未自动添加。无法确认该分块是否还有遗漏。</p>
                  <div v-for="row in localBlockEntities" :key="[row.start,row.end,row.label].join(':')">
                    <span>{{ row.itemText }} · {{ entityNames[row.label] || row.label }} · 第 {{ row.occurrence + 1 }} 处</span>
                    <button type="button" class="text-action" @click="locateBlockEntity(row)">定位原文</button>
                  </div>
                </details>
                <details v-if="modelAssertionDrafts.length" class="layer-failures">
                  <summary>部分原文位置可核对（{{ modelAssertionDrafts.length }} 条）</summary>
                  <p class="caption">标注层仍未通过。以下只供人工核对，未添加或保存，也不代表内容已经核实。</p>
                  <div v-for="row in modelAssertionDrafts" :key="[row.task,row.start,row.end,row.label,row.subject.start,row.object.start].join(':')">
                    <span>{{ taskNames[row.task] }} · {{ row.label }} · 原文第 {{ row.start+1 }}–{{ row.end }} 个字符</span>
                    <p class="caption">{{ row.itemText }}（主体：{{ row.subject.itemText }}；客体：{{ row.object.itemText }}）</p>
                  </div>
                </details>
                <p v-if="candidate.errorMessage" class="inline-error">
                  {{ candidate.errorMessage }}
                </p>
                <div
                  v-if="
                    ['failed', 'partialFailure', 'interrupted'].includes(
                      candidate.state,
                    )
                  "
                  class="button-row"
                >
                  <details v-if="failedLayers.length" class="layer-failures">
                    <summary>{{ failedLayers.map(({ task }) => taskNames[task]).join('、') }}{{ candidate.request?.mode === 'local' ? '待处理' : '未通过' }} · 查看原因</summary>
                    <div v-for="{ task, reason } in failedLayers" :key="task">
                      <span>{{ taskNames[task] }} · {{ reason }}</span>
                      <button v-if="canAnnotate && !isHistorical && !current.archived" class="text-action"
                        @click="beginEditing(task)">人工补标{{ taskNames[task] }}</button>
                    </div>
                  </details>
                  <button v-if="!isHistorical && !current.archived && canAnnotate"
                    class="text-action"
                    @click="showModel([current], candidate)"
                  >
                    重试失败层
                  </button>
                </div>
              </section>
              <div
                class="annotation-workspace immersive-workspace"
                :class="{ 'source-editing': sourceEditing, 'manual-mode': editing }"
              >

                <section
                  class="editor-surface card"
                  :class="{
                    'paper-parchment': preferences.paper === 'parchment',
                  }"
                >
                  <div class="editor-toolbar">
                    <div v-if="editing" class="draft-tools">
                      <label>标注层
                        <select v-model="activeLayer" aria-label="当前标注层"
                          :disabled="saving" @change="focusedIds = []">
                          <option v-for="(name, task) in taskNames" :key="task" :value="task">{{ name }}</option>
                        </select>
                      </label>
                      <button class="tool-button" :disabled="historyLocked || !past.length"
                        aria-keyshortcuts="Control+z Meta+z" title="撤销" aria-label="撤销" @click="travelHistory(false)"><AppIcon name="undo"/></button>
                      <button class="tool-button" :disabled="historyLocked || !future.length"
                        aria-keyshortcuts="Control+Shift+z Meta+Shift+z" title="重做" aria-label="重做" @click="travelHistory(true)"><AppIcon name="redo"/></button>
                    </div>
                    <div v-else class="tool-group">
                      <label class="sr-only" for="readingFont">字体</label
                      ><select
                        id="readingFont"
                        class="form-select form-select-sm"
                        v-model="preferences.fontFamily"
                        aria-label="字体"
                      >
                        <option value="system-ui, sans-serif">系统字体</option>
                        <option value="SimSun, serif">宋体</option>
                        <option value="KaiTi, serif">楷体</option>
                        <option value="monospace">等宽字体</option></select
                      ><label class="sr-only" for="readingSize">字号</label
                      ><select
                        id="readingSize"
                        class="form-select form-select-sm"
                        v-model.number="preferences.fontSize"
                        aria-label="字号"
                      >
                        <option
                          v-for="size in [16, 17, 19, 21, 24, 28]"
                          :key="size"
                          :value="size"
                        >
                          {{ size }}
                        </option></select
                      ><Hint text="调整正文行距"
                        ><select
                          v-model.number="preferences.lineHeight"
                          aria-label="行距"
                        >
                          <option
                            v-for="height in [1.5, 1.8, 2.1, 2.5]"
                            :key="height"
                            :value="height"
                          >
                            {{ height }} 倍
                          </option>
                        </select></Hint
                      >
                    </div>
                    <div class="tool-group">
                      <button
                        v-if="!sourceEditing && !editing"
                        class="tool-button"
                        :disabled="
                          saving ||
                          editing ||
                          processing ||
                          isHistorical ||
                          current.archived ||
                          current.permissions?.editSource === false
                        "
                        title="编辑原文" aria-label="编辑原文" @click="startSourceEditing"
                      >
                        <AppIcon name="pen" :size="18"/></button
                      ><button v-if="!editing && !sourceEditing" type="button" class="tool-button"
                        title="语义分段" aria-label="语义分段" :aria-pressed="segmented" @click="segmented = !segmented">
                        <AppIcon name="paragraphs" :size="18"/></button>
                      <button v-if="!editing && !sourceEditing && canAnnotate && !current.archived" :disabled="saving || processing || isHistorical" class="tool-button" aria-label="新增标注" title="新增标注" @click="beginEditing(activeLayer || 'ner')"><AppIcon name="plus"/></button
                      >
                      <div v-if="editing || (candidate && (saving || primarySave.kind === 'candidate'))"
                        class="save-context">
                        <span v-if="editing" class="draft-count" role="status">
                          {{ saving ? '保存中' : historyLocked ? '有条目待处理' : '未保存' }}
                          · {{ draftLayerCount }}/{{ Object.keys(taskNames).length }} 层
                        </span>
                        <label v-if="(editing ? draftLayerCount : completedLayers) < Object.keys(taskNames).length"
                          class="caption checkbox-label">
                          <input v-model="allowPartial" type="checkbox" :disabled="saving" />
                          {{ editing ? "仅保存已有图层" : "保存成功层" }}
                        </label>
                        <label v-if="editing && !conflictReviewed" class="caption checkbox-label">
                          <input v-model="conflictReviewed" type="checkbox" />已核对最新原文
                        </label>
                      </div>
                      <SaveMenu :key="current.id" :busy="saving || (sourceEditing && editorBusy)"
                        :editing="editing || sourceEditing"
                        :export-base="exportBase" @save="saveCurrent" @discard="discardChanges"
                        @notice="notice = $event" />
                    </div>
                  </div>

                  <div v-if="sourceEditing" class="source-edit-area">
                    <input
                      v-model="editor.title"
                      :disabled="editorBusy"
                      class="inline-title"
                      aria-label="文本标题"
                      maxlength="200"
                    /><textarea
                      v-model="editor.text"
                      :disabled="editorBusy"
                      class="inline-source-editor"
                      aria-label="编辑原始文本"
                      :style="{
                        fontFamily: preferences.fontFamily,
                        fontSize: `${preferences.fontSize}px`,
                        lineHeight: preferences.lineHeight,
                      }"
                      maxlength="20000"
                    ></textarea>
                    <p v-if="editorError" class="inline-error" role="alert">
                      {{ editorError }}
                    </p>
                    <button
                      v-if="editorConflict"
                      class="text-action"
                      @click="reloadTextVersion"
                    >
                      载入最新版本并保留输入
                    </button>
                    <details v-if="editorLatest">
                      <summary>对照最新原文</summary>
                      <p class="text-comparison">
                        {{ editorLatest.revision.textBody }}
                      </p>
                    </details>
                  </div>
                  <div
                    v-else
                    class="document-page"
                    :class="{ 'scanning-page': processing }"
                  >
                    <div class="document-running-label" v-if="processing">
                      <span class="loading-indicator"></span>正在分析 ·
                      已返回图层实时呈现
                    </div>
                    <div v-if="editing" class="draft-guide">
                      <div v-if="canPick" class="pick-switch" role="group" aria-label="选取方式">
                        <button v-for="mode in [true,false]" :key="String(mode)" type="button"
                          :aria-pressed="pointMode === mode" @click="pointMode = mode; clearSelection()">
                          {{ mode ? '首尾点选' : '拖选' }}
                        </button>
                      </div>
                      <span role="status">{{ !canPick
                        ? activeLayer === 'segmentation' ? '每行一个词，按原文顺序分词。' : '应用分词后，为每个词选择词性。'
                        : anchor !== null ? '再点末字完成选取'
                        : pointMode ? '依次点首字和末字，也可拖选' : '拖选正文，点击高亮定位条目' }}</span>
                      <button v-if="anchor !== null" class="text-action cancel-anchor" @click="clearSelection">取消起点</button>
                      <button v-show="anchor === null" class="text-action guide-jump" @click="$refs.inspector.scrollIntoView({block:'start'})">
                        编辑条目 · {{ displayItems.length }}
                      </button>
                    </div>
                    <p v-else class="document-page-label">
                      {{
                        current.source.kind === "corpus"
                          ? "CORPUS / 原始语料"
                          : "DOCUMENT / 原始文本"
                      }}
                    </p>
                    <details v-if="editing && ['ner','keywords'].includes(activeLayer)" class="source-lookup">
                      <summary>查找原文并标注</summary>
                      <form @submit.prevent="locateMatch()">
                        <input v-model="searchText" class="form-control" aria-label="查找原文"
                          placeholder="输入原文中的词语" :disabled="saving" />
                        <button class="tool-button" :disabled="saving || !hits.length">定位</button>
                        <small v-if="searchText && !hits.length" role="status">原文中未找到该词语</small>
                        <select v-if="hits.length > 1 && activeLayer === 'ner'" class="form-select"
                          aria-label="选择出现位置" :value="hits.indexOf(searchRange?.start)"
                          @change="locateMatch(Number($event.target.value))">
                          <option disabled value="-1">选择出现位置</option>
                          <option v-for="(start,index) in hits" :key="start" :value="index">
                            第 {{ index + 1 }} 处 · 第 {{ start + 1 }} 字起
                          </option>
                        </select>
                      </form>
                    </details>
                    <AnnotationCanvas
                      :text="displayText"
                      :editable="canAnnotate && !historyLocked && !isHistorical && !current.archived && !processing" @relabel="relabel"
                      :items="combinedItems"
                      :breaks="visualBreaks"
                      :selectable="canPick && !saving"
                      :point-mode="canPick && pointMode"
                      :picked="picked || (editing && !pointMode && selection ? selection : null)"
                      @point="pickCharacter"
                      :focused-item="focusedIds[0]"
                      :focus-range="searchRange || sourceEvidence"
                      :preferences="preferences"
                      :reveal-key="
                        preferences.reduceMotion
                          ? ''
                          : `${current.id}-${displayRevisionId}`
                      "
                      @select="selectAnnotationRange"
                      @focus="focusAnnotations"
                    />
                  </div>
                  <div class="annotation-actions" v-if="editing || sourceEditing || (candidate && !processing && !isHistorical && completedLayers)">
                  <p v-if="actionError" class="inline-error mb-0 px-3" role="status">{{ actionError }}</p>
                  <div v-if="canPick && selection" class="studio-dock">
                    <fieldset :disabled="saving" class="selection-fields">
                      <span class="draft-excerpt" :title="selection.text">{{ selection.text }}</span>
                      <small role="status">{{ selectionInfo?.error || selectionInfo?.scope || (selection.end - selection.start) + ' 字符' }}</small>
                      <div class="edge-tools">
                        <button v-for="([edge,step,title],i) in edges" :key="title"
                          :aria-label="title" :title="title" type="button"
                          :disabled="!selectionMapForText.adjust(selection,edge,step)"
                          @click="adjustSelection(edge,step)">{{ ['←始','始→','←末','末→'][i] }}</button>
                      </div>
                      <button class="text-action" @click="clearSelection">取消选区</button>
                    </fieldset>
                    <div v-if="activeLayer === 'ner'" class="label-palette" aria-label="添加实体">
                      <button v-for="(name,label,i) in entityNames" :key="label"
                        type="button" :class="'tag-' + label" :disabled="saving"
                        :aria-keyshortcuts="String(i + 1)" @click="applyEntity(label)">
                        <i aria-hidden="true"></i>{{ name }}<kbd>{{ i + 1 }}</kbd>
                      </button>
                    </div>
                    <button v-else-if="activeLayer === 'keywords'" class="btn btn-primary"
                      :disabled="saving || !selectionInfo.item" @click="useSelection">添加关键词</button>
                    <button v-else class="text-action" @click="$refs.inspector.scrollIntoView({block:'start'})">填写{{ taskNames[activeLayer] }}条目 →</button>
                  </div>

                  </div>
                </section>
                <ExtractionRail v-model:hidden="hiddenTags"
                  :show-report="!candidate && !editing && Boolean(reportDocument.snapshot)"
                  @report="viewFrequencies"
                  v-if="!sourceEditing"
                  :tasks="['ner','pos','sentiment','intent','errors']"

                  :layers="insightLayers"
                  side="right"
                  @activate="inspectLayer"
                  :active-task="activeLayer"
                  :job-state="editing ? null : candidate?.state"
                  :selected-tasks="effectiveTasks"
                  :source="currentState"
                  @focus="focusInsight"
                />
                <DocumentInsights
                  :graph-focus="graphFocus"
                  v-if="!sourceEditing"
                  :layers="insightLayers"
                  :source="currentState"
                  :text="displayText"
                  :active-task="activeLayer"
                  @focus="focusInsight"
                />
                <aside v-if="editing" ref="inspector" class="annotation-inspector">
                  <fieldset :disabled="saving" class="inspector-controls">
                    <header>
                      <h2>{{ taskNames[activeLayer] }} · 条目<span>{{ displayItems.length }}</span></h2>
                    </header>
                    <button v-if="editing && activeLayer === 'ner' && entityReview && !draftLayers.ner && !selection"
                      type="button" class="text-action" @click="importEntityReview">
                      带入 {{ entityReview.rows.length }} 条{{ entityReview.retainedFromPreviousAttempt ? '上次候选（待核对）' : entityReview.source === 'local' ? '本地候选（待核对）' : '已定位实体' }}
                    </button>
                    <button v-if="editing && activeLayer === 'ner' && !draftLayers.ner && !selection"
                      type="button" class="text-action" @click="remember('ner'); draftLayers.ner = []">
                      确认本文无实体
                    </button>
                    <KeepAlive v-if="editing"
                      ><ExtraLayerEditor
                        :key="activeLayer"
                        v-if="
                          !['segmentation', 'keywords', 'pos', 'ner'].includes(
                            activeLayer,
                          )
                        "
                        :task="activeLayer"
                        :text="displayText"
                        :selection="selection"
                        :existing="
                          extraEditIndex === null
                            ? null
                            : draftLayers[activeLayer]?.[extraEditIndex]
                        "
                        @add="addExtra"
                        @cancel="extraEditIndex = null; clearSelection()"
                        @pending="pendingExtra"
                    /></KeepAlive>
                    <template v-if="editing && activeLayer === 'segmentation'"
                      ><label class="caption" for="segmentationEditor"
                        >每行一个词，按原文顺序</label
                      ><textarea
                        id="segmentationEditor"
                        v-model="segmentationInput"
                        class="form-control segmentation-editor"
                        rows="12"
                      ></textarea>
                      <button v-if="unappliedWords" class="text-action me-3"
                        @click="segmentationInput = wordInput; actionError = ''">还原输入</button>
                      <button
                        class="btn btn-outline-primary mt-3"
                        :disabled="!unappliedWords"
                        @click="applySegmentation"
                      >
                        应用分词
                      </button></template
                    >
                    <template v-else-if="editing && activeLayer === 'pos'"
                      ><button
                        v-if="!draftLayers.pos"
                        class="btn btn-outline-primary"
                        :disabled="!draftLayers.segmentation"
                        @click="createPos"
                      >
                        按分词建立词性</button
                      ><label
                        v-for="(item, index) in draftLayers.pos || []"
                        :key="index"
                        class="pos-editor-row"
                        ><span>{{
                          draftLayers.segmentation?.[index]?.itemText
                        }}</span
                        ><select
                          :value="item.label"
                          @change="changeLabel('pos', index, $event.target.value)"
                          class="form-select"
                          :aria-label="`词性 ${index + 1}`"
                        >
                          <option disabled value="">选择词性</option>
                          <option v-for="label in meta?.posLabels" :key="label" :value="label">
                            {{ labelNames[label] || label }}
                          </option>
                        </select></label
                      ></template
                    >
                    <template v-else
                      ><div v-if="!displayItems.length" class="inspector-empty">
                        <AppIcon name="layers" /><strong>还没有标注</strong>
                        <span>{{ ['ner','keywords'].includes(activeLayer)
                          ? "在正文选取文字，添加实体或关键词。" : "选择原文证据，填写上方条目。" }}</span>
                      </div>
                      <div v-if="editing && (displayItems.length > 3 || rowQuery)" class="row-search">
                        <input v-model="rowQuery" type="search" class="form-control form-control-sm"
                          aria-label="筛选标注条目" placeholder="按词语或标签筛选" />
                        <small v-if="rowQuery" role="status">{{ detailRows.length }} 条匹配</small>
                      </div>
                      <div v-if="editing" class="annotation-items">
                        <article
                          v-for="{ item, index } in detailRows"
                          :key="item.itemId"
                          class="annotation-item"
                          :class="{ focused: focusedIds.includes(item.itemId) }"
                        >
                          <button
                            class="annotation-item-main"
                            @click="focusInspector(item)"
                          >
                            <span class="item-index">{{ index + 1 }}</span
                            ><span
                              ><strong>{{ item.itemText }}</strong
                              ><small v-if="item.label && activeLayer !== 'ner'">{{
                                entityNames[item.label] ||
                                labelNames[item.label] ||
                                item.label
                              }}</small
                              ><small
                                >{{
                                  activeLayer === "ner"
                                    ? item.spans.length
                                      ? "第 " + (item.spans[0].start + 1) + " 字起"
                                      : "原文未找到"
                                    : itemFrequency(item) + " 次出现"
                                }}</small
                              ></span>
                            ><span
                              v-if="activeLayer !== 'ner'" class="annotation-tag"
                              :class="`tag-${item.label || activeLayer}`"
                              >{{
                                item.label ||
                                (activeLayer === "keywords"
                                  ? `#${index + 1}`
                                  : "词")
                              }}</span
                            >
                          </button>
                          <select v-if="activeLayer === 'ner'" :value="draftLayers.ner[index].label"
                            class="form-select inline-entity" title="直接修改实体类别" :class="'tag-' + item.label"
                            aria-label="修改实体标签"
                            @change="changeLabel('ner', index, $event.target.value); $event.target.value = draftLayers.ner[index].label">
                            <option v-for="(name,label) in entityNames" :key="label" :value="label">{{ name }}</option>
                          </select>
                          <div
                            v-if="focusedIds.includes(item.itemId)"
                            class="annotation-item-detail"
                          >
                            <p
                              v-if="item.suggestion !== undefined"
                              class="correction-detail"
                            >
                              建议：{{ item.suggestion || "删除"
                              }}<small>{{ item.explanation }}</small>
                            </p>
                            <span v-for="span in item.spans" :key="span.start"
                              >{{ span.start }}–{{ span.end }}</span
                            ><button
                              v-if="
                                editing &&
                                ![
                                  'segmentation',
                                  'keywords',
                                  'ner',
                                  'pos',
                                ].includes(activeLayer)
                              "
                              class="text-action"
                              @click="editExtra(index)"
                            >
                              编辑条目</button
                            ><button
                              v-if="
                                editing &&
                                !['segmentation', 'pos'].includes(activeLayer)
                              "
                              class="text-action"
                              @click="removeExtra(index)"
                            >
                              移除标注
                            </button>
                          </div>
                        </article>
                      </div></template
                    >
                    <footer class="inspector-footer">
                      <div
                        v-for="(name, label) in entityNames"
                        v-show="activeLayer === 'ner'"
                        :key="label"
                      >
                        <i :class="`entity-dot entity-${label}`"></i>{{ name }}
                      </div>
                      <span v-if="activeLayer !== 'ner'"
                        >{{ taskNames[activeLayer] }} ·
                        人工草稿</span
                      >
                    </footer>
                  </fieldset>
                </aside>
              </div>
            </template>
            <template v-else-if="page === 'jobs'"
              ><section class="page-heading">
                <div>
                  <h1>标注任务</h1>
                  <p class="muted">
                    {{ batches.filter(j=>["running","queued"].includes(j.state)).length }} 个进行中 · {{ batches.length }} 个任务
                  </p>
                </div>
                <button
                  class="btn btn-outline-primary"
                  :disabled="refreshBusy"
                  @click="refresh"
                >
                  刷新任务
                </button>
              </section>
              <div v-if="!jobs.length" class="empty-state surface">
                <AppIcon name="jobs" />
                <h2>暂无标注任务</h2>
                <button class="text-action" @click="navigate('library')">
                  从文本库开始 →
                </button>
              </div>
              <template v-else
                ><div class="queue-controls">
                <nav
                  class="job-tabs nav nav-pills"
                  :class="{ completed: jobTab === 'completed' }"
                  aria-label="任务分类"
                >
                  <button
                    v-for="[id, label] in [
                      ['pending', '待操作'],
                      ['completed', '已完成'], ['all','全部'],
                    ]"
                    :key="id"
                    class="nav-link"
                    :class="{ active: jobTab === id }"
                    :aria-pressed="jobTab === id"
                    @click="jobTab = id"
                  >
                    {{ label }}
                    <small>{{
                      batches.filter(
                        (job) =>
                          inJobTab(job, id),
                      ).length
                    }}</small>
                  </button>
                </nav>
                <nav v-if="jobPages > 1" class="queue-pages" aria-label="任务分页">
                  <button class="btn" :disabled="jobPage === 1" @click="jobPage--">上一页</button>
                  <span>{{ jobPage }} / {{ jobPages }}</span>
                  <button class="btn" :disabled="jobPage === jobPages" @click="jobPage++">下一页</button>
                </nav>
                </div>
                <section class="surface task-list compact-table-wrap" :key="jobPage">
                  <p v-if="!visibleJobs.length" class="muted p-4 mb-0">
                    此分类暂无任务。
                  </p>
                  <table v-else class="compact-table">
                    <thead>
                      <tr>
                        <th v-for="(label,key) in {title:'任务名称',createdAt:'创建时间',provider:'供应商',state:'状态'}" :key="key">
                          <button class="table-title" @click="sortJobs(key)">{{label}} {{jobOrder===key ? jobDirection>0?'↑':'↓':'↕'}}</button>
                        </th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="job in pageJobs" :key="job.id">
                        <td>
                          <TaskBatch v-if="job.items.length > 1" :job="job" @open="openCandidate"/>
                          <button v-else class="table-title" @click="openCandidate(job.id)"><i class="sheet-icon"/>{{job.title}}</button>
                        </td>
                        <td>{{ timestamp(job.createdAt) }}</td><td>{{ job.provider }}</td>
                        <td><LayerStatus v-if="job.items.length===1" :job="job"/>
                          <span v-else class="quiet-badge" :data-state="job.state">{{stateNames[job.state]}}</span></td>
                        <td><button v-if="job.items.length===1" class="text-action" @click="openCandidate(job.id)">查看 →</button>
                          <progress v-else max="100" :value="job.percent"/></td>
                      </tr>
                    </tbody>
                  </table>
                </section></template
              ></template
            >
            <ModelLogs v-else-if="page === 'logs'" />
            <StatisticsView
              v-else-if="page === 'statistics'"
              :statistics="statistics"
              @refresh="refresh"
            /></div
        ></Transition>
      </main>
    </div>
    <dialog
      ref="editorDialog"
      class="workspace-dialog"
      @cancel.prevent="closeEditor"
    >
      <form novalidate @submit.prevent="saveText">
        <header>
          <div>
            <h2>{{ editor.id ? "编辑文本" : "新建文本" }}</h2>
          </div>
          <button
            type="button"
            class="close-button"
            :disabled="editorBusy"
            aria-label="关闭文本编辑器"
            @click="closeEditor"
          >
            ×
          </button>
        </header>
        <div class="dialog-body">
          <label class="form-label" for="documentTitle">标题</label
          ><input
            id="documentTitle"
            v-model="editor.title"
            :disabled="editorBusy"
            class="form-control"
            maxlength="200"
            required
          /><label class="form-label mt-3" for="documentText">正文</label
          ><textarea
            id="documentText"
            v-model="editor.text"
            :disabled="editorBusy"
            class="form-control text-editor"
            rows="10"
            required
            placeholder="粘贴或输入中文文本…"
          ></textarea>
          <p class="caption muted mt-2">
            {{ Array.from(editor.text).length }} / 10,000 字符
          </p>
          <p v-if="editorError" class="inline-error" role="alert">
            {{ editorError }}
          </p>
          <button
            v-if="editorConflict"
            type="button"
            class="text-action"
            @click="reloadTextVersion"
          >
            载入最新版本并保留输入
          </button>
          <details v-if="editorLatest">
            <summary>最新保存原文</summary>
            <p class="text-comparison">{{ editorLatest.revision.textBody }}</p>
          </details>
        </div>
        <footer>
          <button
            type="button"
            class="btn btn-outline-primary"
            :disabled="editorBusy"
            @click="closeEditor"
          >
            取消</button
          ><button class="btn btn-primary" :disabled="editorBusy">
            {{ editorBusy ? "保存中…" : "保存文本" }}
          </button>
        </footer>
      </form>
    </dialog>
    <DatasetDialog ref="datasetDialog" :busy="importBusy" @upload="importFiles"/>
    <dialog
      ref="modelDialog"
      class="workspace-dialog model-dialog"
      @cancel="modelBusy && $event.preventDefault()"
    >
      <form @submit.prevent="startModel">
        <header>
          <div>
            <h2>{{ retryTarget ? "重试标注" : "自动标注" }}</h2>
          </div>
          <button
            type="button"
            class="close-button"
            :disabled="modelBusy"
            aria-label="关闭自动标注"
            @click="modelDialog.close()"
          >
            ×
          </button>
        </header>
        <div class="dialog-body annotation-dialog-body">
          <div class="selected-files">
            <button type="button" :disabled="modelTargets.length<2" :aria-expanded="expandedTargets" @click="expandedTargets=!expandedTargets">
              <i class="sheet-icon" :class="{stacked:modelTargets.length>1}"/>{{modelTargets.length>1?'已选 '+modelTargets.length+' 个文本':modelTargets[0]?.title}}
              <span v-if="modelTargets.length>1">{{expandedTargets?'⌃':'⌄'}}</span>
            </button>
            <div class="selected-list" :class="{unfold:expandedTargets}"><div>
              <div class="job-line" v-for="item in modelTargets" :key="item.id"><i class="sheet-icon"/>{{item.title}}</div>
            </div></div>
            <small v-if="retryPlan?.verified">{{retryPlan.summary}}</small>
            <small v-else-if="retryPlanBusy" role="status">正在核对可保留图层与补跑范围…</small>
            <p v-else-if="retryPlanError" class="inline-error" role="alert">{{ retryPlanError }}
              <button type="button" class="text-action" @click="loadRetryPlan">重新核对</button>
            </p>
          </div>
          <fieldset :disabled="modelBusy" class="annotation-dialog-field">
            <legend>{{ retryTarget ? "本次补跑方式" : "标注方式" }}</legend>
            <select :value="dialogMode" class="form-select" :aria-label="retryTarget ? '本次补跑方式' : '标注方式'" @change="changeAnnotationMode($event.target.value)">
              <option v-for="(label, key) in annotationModeLabels" :key="key" :value="key">{{ label }}</option>
            </select>
          </fieldset>
          <p v-if="retryTarget" class="caption">上次使用「{{ annotationModeLabels[retryTarget.request?.mode || "hybrid"] }}」。本次选择不影响下次新建标注。</p>
          <fieldset v-if="!retryTarget" :disabled="modelBusy" class="annotation-dialog-field">
            <legend class="visually-hidden">标注图层</legend>
            <div class="task-presets"><strong>标注图层 · {{selectedTasks.length}}</strong>
              <button type="button" class="text-action" @click="selectedTasks = ['keywords','pos','ner']">快速</button>
              <button type="button" class="text-action" @click="selectedTasks = [...enabledLayerKeys]">全选</button>
              <button type="button" class="text-action" @click="selectedTasks = []">清空</button>

            </div>
            <div class="task-options">
              <label
                v-for="(name, task) in automaticLayers"
                :key="task"
                class="checkbox-label"
                ><input
                  v-model="selectedTasks"
                  type="checkbox"
                  class="form-check-input"
                  :value="task"
                  :disabled="!enabledLayerKeys.includes(task)"
                /><AppIcon :name="task" /><span>{{ name }}</span></label
              >
            </div>
            <p v-if="annotationMode === 'local'" class="caption">词性会同时返回分词。自动标注结果可在保存前核对和修改。</p>
          </fieldset>
          <fieldset v-if="(!retryTarget || retryPlan?.verified) && !localOnly" :disabled="modelBusy" class="annotation-dialog-field">
            <legend>模型供应商</legend>
            <p v-if="!modelPreferences.providers.length" class="muted">
              请先在设置中配置模型供应商。
            </p>
            <ModelPicker v-model="dialogProvider" :providers="modelPreferences.providers" @configure="modelDialog.close();settingsTab='model';openSettings()"/>
          </fieldset>
          <p v-if="(!retryTarget || retryPlan?.verified) && localOnly" class="caption">仅在服务端本地处理，原文不会发送到第三方模型。</p>
          <div v-else-if="!retryTarget || retryPlan?.verified" class="consent-panel">
            <strong v-if="retryPlan?.destination">{{ retryPlan.destination }}</strong
            ><label class="checkbox-label caption"
              ><input
                v-model="dialogOptions.remoteConsent" :disabled="modelBusy"
                type="checkbox"
                class="form-check-input"
              />同意向所选模型发送文本</label
            >
            <label class="checkbox-label caption">
              <input v-model="dialogOptions.autoRepair" :disabled="modelBusy || !dialogOptions.remoteConsent" type="checkbox" class="form-check-input" />
              校验失败时补跑一次，可能额外计费
            </label>
          </div>
          <p v-if="modelError" class="inline-error" role="alert">
            {{ modelError }}
          </p>
        </div>
        <footer>
          <button
            type="button"
            class="btn btn-outline-primary"
            :disabled="modelBusy"
            @click="modelDialog.close()"
          >
            取消</button
          ><button
            class="btn btn-primary"
            :disabled="
              modelBusy || (retryTarget && !retryPlan?.verified) || (!localOnly && !modelPreferences.providers.length)
            "
          >
            {{
              modelBusy ? "提交中…" : retryTarget ? "重试失败层" : "开始标注"
            }}
          </button>
        </footer>
      </form>
    </dialog>
    <dialog
      ref="settingsDialog" @click="outsideDialog($event, closeSettings)"
      @close="settingsOpen = false"
      class="workspace-dialog settings-dialog"
      @cancel.prevent="closeSettings"
    >
      <div class="settings-form">
        <header>
          <div>
            <h2>设置</h2>
          </div>
          <h3>{{ settingEntries.find(([id]) => id === settingsTab)?.[1] }}</h3>
          <button
            class="close-button"
            type="button"
            aria-label="关闭设置"
            :disabled="settingsBusy"
            @click="closeSettings"
          >
            ×
          </button>
        </header>
        <div class="dialog-body settings-body">
          <nav class="settings-tabs" aria-label="设置导航">
            <div class="settings-links"><a href="/" target="_blank">Smark · v{{version}}</a><span role="status" v-if="settingsBusy">保存中</span><a href="https://github.com/Ceeyu-iooi/Semanote-Agent" aria-label="GitHub 项目主页" target="_blank" rel="noopener"><svg width="18" viewBox="0 0 16 16"><path fill="currentColor" d="M8 0a8 8 0 0 0-2.5 15.6c.4.1.55-.17.55-.39v-1.5c-2.23.48-2.7-.95-2.7-.95-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.88.87 2.34.66.07-.52.28-.87.51-1.07-1.78-.2-3.65-.89-3.65-3.96 0-.88.32-1.59.83-2.15-.08-.2-.36-1.02.08-2.12 0 0 .68-.22 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.52.56.83 1.27.83 2.15 0 3.08-1.87 3.75-3.66 3.95.29.25.55.74.55 1.5v2.2c0 .22.15.49.55.39A8 8 0 0 0 8 0"/></svg></a></div><label class="settings-search"
              ><span class="visually-hidden">搜索设置</span
              ><input
                v-model="settingsSearch"
                type="search"
                placeholder="搜索设置"
            /></label>
            <button
              v-for="[id, label] in filteredSettingEntries"
              :key="id"
              type="button"
              :class="{ selected: settingsTab === id }"
              :aria-current="settingsTab === id ? 'page' : undefined"
              @click="settingsTab = id"
            >
              <AppIcon :name="({general:'settings',appearance:'sun',notifications:'bell',shortcuts:'keyboard',model:'code',usage:'chart'})[id]" :size="18" />{{ label }}
            </button>
            <p v-if="!filteredSettingEntries.length" class="muted settings-empty">
              无匹配设置
            </p>
          </nav>
          <div v-if="settingsOpen" class="settings-content" :key="settingsTab">

            <div v-if="settingsTab === 'general'" class="settings-fields">
              <div class="settings-row">
                <div><strong>当前模型</strong><p>用于下一次自动标注。默认模型可在模型 API 中更改。</p></div>
                <ModelPicker v-model="provider" :providers="modelPreferences.providers" @configure="settingsTab = 'model'"/>
              </div>
              <div class="settings-row">
                <div>
                  <strong>当前账户</strong>
                  <p>
                    {{
                      sessionUser?.displayName ||
                      sessionUser?.username ||
                      "本机用户"
                    }}
                  </p>
                </div>

              </div>
              <AvatarPicker/>
              <div class="settings-row">
                <div>
                  <strong>开发者中心</strong>
                  <p>设计规范、系统架构与真实 Git 时间轴</p>
                </div>
                <a class="button secondary" href="/developer">打开开发者中心</a>
              </div>

            </div>
            <div
              v-else-if="settingsTab === 'shortcuts'"
              class="settings-fields"
            >
              <div
                v-for="[keys, action] in [
                  ['Alt + 1', '总览'],
                  ['Alt + 2', '文本库'],
                  ['Alt + 3', '统计概览'],
                  ['Alt + ,', '打开设置'],
                  ['Esc', '关闭弹窗'],
                ]"
                :key="keys"
                class="settings-row"
              >
                <span>{{ action }}</span
                ><kbd>{{ keys }}</kbd>
              </div>
            </div>
            <div
              v-else-if="settingsTab === 'notifications'"
              class="settings-fields"
            >
              <label class="switch-row"
                >任务完成时显示页面通知<input
                  v-model="preferences.taskNotifications"
                  type="checkbox"
                  role="switch"
              /></label>
              <p class="muted">仅在当前工作区显示，不请求系统通知权限</p>
            </div>
            <ModelLogs v-else-if="settingsTab === 'usage'" />
            <div
              v-else-if="settingsTab === 'appearance'"
              class="settings-fields"
            >
              <div class="settings-row"><span>模式</span><ThemeToggle previews /></div>
              <MaterialChooser />
              <label
                >文字大小
                <select
                  v-model.number="preferences.fontSize"
                  class="form-select"
                >
                  <option
                    v-for="size in [16, 17, 19, 21, 24, 28]"
                    :key="size"
                    :value="size"
                  >
                    {{ size }} px
                  </option>
                </select></label
              ><label
                >阅读纸面<select
                  v-model="preferences.paper"
                  class="form-select"
                >
                  <option value="white">纯白</option>
                  <option value="parchment">浅灰</option>
                </select></label
              ><label class="switch-row"
                >紧凑布局<input
                  v-model="preferences.compact"
                  type="checkbox"
                  role="switch" /></label
              ><label class="switch-row"
                >减少动态效果<input
                  v-model="preferences.reduceMotion"
                  type="checkbox"
                  role="switch"
              /></label>
              <p class="caption muted">
                界面设置即时生效，仅保存在当前浏览器。
              </p>
            </div>
            <fieldset
              v-else-if="settingsTab === 'model'"
              class="settings-fields model-preferences-fields"
              :disabled="!writableSettings || settingsLoading || settingsBusy"
            >
              <ModelProviders v-model="modelSettingsDraft" />
            </fieldset>
            <p v-if="settingsError" class="inline-error" role="alert">
              {{ settingsError }}
            </p>
          </div>
        </div>

      </div>
    </dialog>
  </div>
  <main v-else class="surface empty-state workspace-stopped" role="status">
    <h1>工作区已退出</h1>
    <p>本地服务和数据库已关闭。可关闭此页面，或双击 start.bat 重新启动。</p>
  </main>
  <dialog
    ref="importDialog"
    class="workspace-dialog action-dialog"
    aria-labelledby="import-dialog-title"
    aria-describedby="import-dialog-description"
  >
    <form v-if="importChoice" method="dialog">
      <header><h2 id="import-dialog-title">选择 CSV 导入数量</h2></header>
      <div class="dialog-body action-dialog-body">
        <div class="import-file-summary">
          <strong>{{ importChoice.name }}</strong>
          <span class="muted"
            >共 {{ importChoice.count.toLocaleString() }} 份非空文本</span
          >
        </div>
        <label class="import-count-field">
          <span>导入数量</span>
          <input
            v-model.number="importChoice.limit"
            class="form-control"
            type="number"
            min="1"
            :max="importChoice.count"
            required
            autofocus
            aria-describedby="import-dialog-description"
          />
        </label>
        <p id="import-dialog-description" class="muted">
          从文件开头按行列顺序导入。
        </p>
      </div>
      <footer>
        <button
          type="button"
          class="btn btn-outline-secondary"
          @click="importDialog.close()"
        >
          取消
        </button>
        <button class="btn btn-primary" value="import">开始导入</button>
      </footer>
    </form>
  </dialog>
  <dialog
    ref="exitDialog"
    class="workspace-dialog action-dialog"
    aria-labelledby="exit-dialog-title"
    aria-describedby="exit-dialog-description"
    @cancel="exitBusy && $event.preventDefault()"
  >
    <form @submit.prevent="stopWorkspace">
      <header><h2 id="exit-dialog-title">退出工作区？</h2></header>
      <div class="dialog-body action-dialog-body">
        <p id="exit-dialog-description">
          退出会关闭本机后端和 MySQL 数据库。其他已打开的工作区页面也会断开。
        </p>
        <p v-if="exitError" class="feedback error-feedback" role="alert">
          {{ exitError }}
        </p>
      </div>
      <footer>
        <button
          type="button"
          class="btn btn-outline-secondary"
          :disabled="exitBusy"
          autofocus
          @click="exitDialog.close()"
        >
          取消
        </button>
        <button class="btn btn-danger" :disabled="exitBusy">
          {{ exitBusy ? "正在关闭…" : "退出并关闭服务" }}
        </button>
      </footer>
    </form>
  </dialog>
</template>
