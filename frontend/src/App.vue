<script setup>
import VersionDiff from "./components/VersionDiff.vue";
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
import AnnotationCanvas from "./components/AnnotationCanvas.vue";
import { rawFromLayers, captureEdit, restoreEdit, sourceDraftChanged } from "./manualDraft.js";
import { partialSpeechReviews, partialDraftBase, speechDraftItems, speechDraftCoverage, speechLabels } from "./partialSpeech.js";
import { draftFromReceipt, reviewFromSnapshot, mergeCandidateDraft, publishableLayers, issueNames, layerLabels } from "./editableReview.js";
import LayerReviewEditor from "./components/LayerReviewEditor.vue";
import AppIcon from "./components/AppIcon.vue";
import Hint from "./components/Hint.vue";
const StatisticsView = defineAsyncComponent(() => import("./components/StatisticsView.vue"));
import DocumentInsights from "./components/DocumentInsights.vue";
const ModelLogs = defineAsyncComponent(() => import("./components/ModelLogs.vue"));
import ModelProviders from "./components/ModelProviders.vue";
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
import AnnotationChat from "./components/AnnotationChat.vue";
import DashboardView from "./components/DashboardView.vue";
const CollaborationView = defineAsyncComponent(() => import("./components/CollaborationView.vue"));
import { sessionUser, endSession } from "./session.js";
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
  draftEntityReview, independentLocalNerReview,
  draftFailedBlockEntities,
  draftModelAssertions, draftLocalSentimentReview, draftRoleOccurrenceOptions,
  reviewLocation,
  executionSummary,
  jobFailureSummary,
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
    await endSession();
    location.reload();
  } catch (error) {
    actionError.value = message(error);
  } finally {
    accountBusy.value = false;
  }
}
function shortcut(event) {
  if (editing.value && !event.isComposing && !event.altKey &&
      (event.ctrlKey || event.metaKey) && !document.querySelector("dialog:modal") &&
      !event.target.closest('input,textarea,select,[contenteditable="true"]') &&
      ["z", "y"].includes(event.key.toLowerCase())) {
    event.preventDefault();
    travelHistory(event.key.toLowerCase() === "y" || event.shiftKey);
    return;
  }
  if (
    document.querySelector("dialog:modal") ||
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
watch(editing, (value) => {
  if (!value) {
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
      ? (reviewDraft.value ? "生成完成 · 可编辑草稿" : "人工草稿 · 未保存")
      : historicalSnapshot.value
        ? historicalSnapshot.value.id
          ? "历史快照 · 只读"
          : "历史原文 · 无标注"
        : candidate.value
          ? (draftFromReceipt(current.value,candidate.value)? "生成完成 · 待复核" : `自动候选 · ${stateNames[candidate.value.state] || candidate.value.state}`)
          : current.value?.snapshot
            ? (pendingReviewCount.value ? `已保存快照 · ${pendingReviewCount.value} 处待核对` : "已保存快照")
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
      started?.data ?? await request("/workspace", { cache: "no-store" });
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
const libraryEntry = ref("all");
function navigate(destination, libraryFilter = "all") {
  if (destination !== "insights") reportTask.value = null;
  if(["insights","workspace"].includes(destination) && page.value==="library" && preview.value) {
    openDocument(preview.value.id,destination==="workspace",null,destination,preview.value);
    return;
  }

  if (archiveBusy.value || page.value === destination) return;
  if (!leaveDraft()) return;
  documentSequence++;
  editSession++;
  editing.value = false;
  sourceEditing.value = false;
  preview.value=null;
  libraryEntry.value = libraryFilter === "unassigned" ? "unassigned" : "all";
  page.value = destination;
  actionError.value = "";
  if (destination === "statistics") refresh();
}
function displayDocument(document, restored = null, destination = "workspace") {
  current.value = document;
  candidate.value = restored;
  historicalSnapshot.value = null;
  preview.value = null;
  focusedIds.value = [];
  editing.value = false;
  editSession++;
  conflictPending.value = false;
  conflictReviewed.value = true;
  allowPartial.value = false;
  editorLayerOpen.value=null;
  pickedReviewIssue.value=null;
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
    // The list only contains job summaries. When every selected layer failed
    // the strict full-coverage check, the latest job can still hold precise
    // sentence proposals. Never swap out a saved snapshot or a preferred job.
    if (recover && !preferredJob && !document.snapshot && !document.archived && document.permissions?.annotate !== false) {
      const newest = jobs.value.find(j => j.documentId === id && j.revisionId === document.currentRevisionId);
      if (newest?.state === "failed") {
        const detail = await request("/jobs/" + newest.id).catch(() => null);
        if (sequence !== documentSequence || session !== editSession) return false;
        if (detail?.id === newest.id && detail.documentId===document.id && detail.revisionId===document.currentRevisionId && detail.request?.text===document.revision?.textBody)
          restored = detail;
      }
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
  if (!window.confirm('将选中的 ' + rows.length + ' 份文本移入回收站？原文和标注历史可恢复；现有分配会解除，未完成的标注任务会终止。')) return;
  if (!leaveDraft()) return;
  archiveBusy.value = true;
  try {
    const {count} = await send("/documents/archive-selection", rows.map(({id, rowVersion}) => ({id, rowVersion})));
    archivedBatch.value++;
    if (rows.some(row => row.id === current.value?.id)) {
      returnCurrent();
      editing.value = false;
      sourceEditing.value = false;
      current.value = null;
    }
    await refresh();
    notice.value = "已将 " + count + " 份文本移入回收站。";
  } catch (error) {
    actionError.value = error.status === 409 ? "所选文本有变化，整批未删除。请取消选择后重新选择。" : message(error);
    await refresh();
  } finally { archiveBusy.value = false; }
}
function onPurged(ids) {
  documentSequence++;
  if(ids.includes(current.value?.id)) {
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
      sourceEditing.value = false;
      editorSession++;
      if (archived) {
        candidate.value = null;
        historicalSnapshot.value = null;
      }
      current.value = updated;
    }
    removedRow.value = {id: document.id, archived, at: Date.now()};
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
const independentLocalReview=computed(()=>independentLocalNerReview(current.value,candidate.value,{
  historical:isHistorical.value,canAnnotate:canAnnotate.value,
}));
// Keep both sets of successful layers. If a saved and current layer disagree,
 // or a saved NER already exists, preview only rather than silently choosing one.
function combinedReviewDraft() {
  if (!independentLocalReview.value) return null;
  const saved=current.value?.snapshot;
  const keep=saved?rawFromLayers(saved.layers,displayText.value):{};
  if (keep.ner) return null;
  const fresh=rawFromLayers(candidate.value.response.layers,displayText.value);
  for(const [task,rows] of Object.entries(fresh)){
    if(task==="ner" || (keep[task] && JSON.stringify(keep[task])!==JSON.stringify(rows)))return null;
    if(!keep[task])keep[task]=rows;
  }
  return keep;
}
function importIndependentNer() {
  const review=independentLocalReview.value;
  if (!review || editing.value || saving.value || processing.value || sourceEditing.value ||
      current.value?.snapshot?.layers?.ner?.status==="success") return;
  const base=combinedReviewDraft();
  if (!base) return;
  beginEditing("ner",{preferSavedSnapshot:true});
  if (!editing.value || draftLayers.value.ner) return;
  draftLayers.value=base;
  remember("ner");
  draftLayers.value.ner=review.rows.map(({itemText,label,occurrence})=>({itemText,label,occurrence}));
  activeLayer.value="ner";
  notice.value="已带入独立本地候选，尚未保存。请逐条核对；远端失败状态不变。";
}
const localBlockEntities = computed(() => draftFailedBlockEntities(current.value, candidate.value, {
  historical: isHistorical.value,
  canAnnotate: canAnnotate.value,
}));
const modelAssertionDrafts = computed(() => draftModelAssertions(current.value, candidate.value, {
  historical: isHistorical.value,
  canAnnotate: canAnnotate.value,
}));
const roleOccurrenceDrafts=computed(()=>draftRoleOccurrenceOptions(current.value,candidate.value,{
  historical:isHistorical.value,canAnnotate:canAnnotate.value,
}));
const roleOccurrenceNames={subject:"主体",object:"客体",time:"时间",location:"地点",cause:"原因",result:"结果"};
const roleOccurrenceKinds={uniqueInCitation:"引证内唯一字面",multipleInCitation:"引证内多处，未选定",outsideCitation:"仅在引证外出现",modelSelected:"模型显式给定（未确认）",invalidExplicit:"模型位置编号无效",roleSentence:"模型所指句内候选"};
async function locateRoleOccurrence(row, role, option) {
  const version = displayRevisionId.value;
  const job = candidate.value?.id;
  const available = () => job && candidate.value?.id === job && displayRevisionId.value === version &&
    roleOccurrenceDrafts.value.includes(row) && row.roles.includes(role) && role.options.includes(option) &&
    !editing.value && !saving.value && !processing.value && !sourceEditing.value;
  if (!available()) return;
  inspectLayer(row.task);
  // Switching layers clears the previous selection. Wait for that watcher
  // before assigning the new range, then recheck this exact job and revision.
  await nextTick();
  if (!available() || activeLayer.value !== row.task) return;
  const range = reviewLocation(displayText.value, {itemText:role.itemText,...option});
  if (!range) return;
  searchRange.value = range;
  revealAnnotation(row.task, null, range.start);
  notice.value = "已定位角色在原文中的位置，未添加或保存标注。";
}
const reviewDraft = ref(null), pickedReviewIssue = shallowRef(null);
const reviewState = computed(()=>{
  if(sourceEditing.value) return null;
  if(editing.value) return reviewDraft.value;
  if(isHistorical.value){
    const snapshot=historicalSnapshot.value;
    return snapshot?.revision ? reviewFromSnapshot({...current.value,revision:snapshot.revision},snapshot) : null;
  }
  return reviewFromSnapshot(current.value);
});
const pendingReviewCount=computed(()=>Object.values(reviewState.value?.tasks||{}).reduce((count,entry)=>count+entry.issues.filter(i=>!i.reviewed).length,0));
const reviewTitle=computed(()=>pendingReviewCount.value ? "生成完成 · 待复核" : "已人工核对");
const activeReviewIssues=computed(()=>reviewState.value?.tasks?.[activeLayer.value]?.issues||[]);
const uncertainRanges=computed(()=>activeReviewIssues.value.filter(i=>!i.reviewed));
const editorLayerOpen=ref(null);
const activeManualEditor=computed(()=>activeLayer.value && !sourceEditing.value && !processing.value &&
  (activeReviewIssues.value.length || editorLayerOpen.value===activeLayer.value));
function openManualLayer(task){
  if(!canAnnotate.value || isHistorical.value || current.value?.archived || saving.value || processing.value || sourceEditing.value || !Object.hasOwn(taskNames,task))return;
  if(!editing.value)beginEditing(task);
  if(!editing.value)return;
  editorLayerOpen.value=task;
  inspectLayer(task);
}
function selectWorkbenchLayer(task){
  inspectLayer(task);
  if(task&&candidate.value?.response?.layers?.[task]?.status==="failed"&&!speechReviews.value[task]&&!editing.value&&!isHistorical.value&&canAnnotate.value)openManualLayer(task);
}
function resolveEditedRange(start,end){
  for(const issue of reviewDraft.value?.tasks?.[activeLayer.value]?.issues||[])
    if(issue.start===start&&issue.end===end)issue.reviewed=true;
}
function replaceLayerRows(rows,range=null){
  const task=activeLayer.value;
  if(!editing.value||saving.value||!Array.isArray(rows)||!Object.hasOwn(taskNames,task))return;
  pickedReviewIssue.value=null;
  remember(task);
  if(range && ["sentiment","intent","semantic"].includes(task)) {
    rows=rows.map(row=>({row,start:positions(displayText.value,row.itemText)[row.occurrence??0]}))
      .sort((a,b)=>a.start-b.start).map(entry=>entry.row);
  }
  draftLayers.value[task]=JSON.parse(JSON.stringify(rows));
  if(task==="segmentation")delete draftLayers.value.pos;
  if(range)resolveEditedRange(range.start,range.end);
  clearSelection();
}
function confirmReviewIssue({issue,reviewed}){
  const task=activeLayer.value;
  if(saving.value||isHistorical.value||!canAnnotate.value)return;
  if(!editing.value)beginEditing(task);
  const match=reviewDraft.value?.tasks?.[task]?.issues.find(i=>i.start===issue.start&&i.end===issue.end&&i.reason===issue.reason);
  if(!match||!editing.value)return;
  remember(task);
  match.reviewed=reviewed===true;
  pickedReviewIssue.value=null;
  // Confirmation is a human review action, not a fabricated semantic label.
}
async function locateReviewRange(range){
  if(!range||!Number.isSafeInteger(range.start)||!Number.isSafeInteger(range.end))return;
  searchRange.value={start:range.start,end:range.end,text:Array.from(displayText.value).slice(range.start,range.end).join("")};
  await nextTick();revealAnnotation(activeLayer.value,null,range.start);
}
function reviewPoint({start,end}){
  const issue=uncertainRanges.value.find(i=>i.start<end&&start<i.end);
  if(!issue)return;
  if(canAnnotate.value&&!isHistorical.value&&!current.value?.archived) {
    openManualLayer(activeLayer.value);
    if(editing.value && !saving.value && !processing.value)pickedReviewIssue.value={...issue};
  }
}
const speechReviews = computed(() => partialSpeechReviews(current.value, candidate.value, {
  historical: isHistorical.value, canAnnotate: canAnnotate.value,
}));
const importedSpeech = ref({});
const speechCards = computed(() => {
  if (sourceEditing.value || processing.value || reviewState.value) return {};
  const cards = {};
  for (const [task, review] of Object.entries(speechReviews.value)) {
    const hasDraft = editing.value && task in draftLayers.value;
    if (hasDraft && !importedSpeech.value[task]) continue;
    cards[task] = hasDraft
      ? {...speechDraftCoverage(review, draftLayers.value[task]), inDraft: true}
      : {...review, importable: !saving.value && (editing.value
        ? current.value.snapshot?.layers?.[task]?.status !== "success"
        : partialDraftBase(current.value, candidate.value, task) !== null)};
  }
  return cards;
});
function importSpeechReview(task) {
  const review = speechReviews.value[task], card = speechCards.value[task];
  if (!review || !card?.importable || sourceEditing.value || saving.value || processing.value || isHistorical.value) return;
  if (!editing.value) {
    const base = partialDraftBase(current.value, candidate.value, task);
    if (!base) return;
    beginEditing(task, {preferSavedSnapshot: true});
    if (!editing.value) return;
    draftLayers.value = base;
  }
  if (Object.hasOwn(draftLayers.value, task)) return;
  remember(task);
  draftLayers.value[task] = speechDraftItems(review);
  importedSpeech.value[task] = {revisionId: current.value.currentRevisionId, textHash: current.value.revision.textHash};
  inspectLayer(task);
  notice.value = "已带入人工草稿，尚未保存。请核对候选并补齐未判定的句子。";
}
async function locateSpeechRow({task, start}) {
  const job = candidate.value?.id, revision = displayRevisionId.value;
  inspectLayer(task);
  await nextTick();
  if (candidate.value?.id !== job || displayRevisionId.value !== revision || activeLayer.value !== task) return;
  const row = speechCards.value[task]?.rows.find(r => r.start === start);
  const range = row && reviewLocation(displayText.value, row);
  if (!range) return;
  searchRange.value = range;
  revealAnnotation(task, null, range.start);
}
function labelSpeechGap({task, start, label}) {
  if (!editing.value || saving.value || !speechLabels[task]?.includes(label)) return;
  const card = speechCards.value[task], row = card?.rows.find(r => r.start === start);
  if (!card?.inDraft || row?.label !== null || !reviewLocation(displayText.value, row)) return;
  remember(task);
  draftLayers.value[task].push({itemText: row.itemText, occurrence: row.occurrence, label});
}
const localSentimentReview=computed(()=>speechReviews.value.sentiment ? null : draftLocalSentimentReview(current.value,candidate.value,{
  historical:isHistorical.value,canAnnotate:canAnnotate.value,
}));
function locateSentimentReview(row) {
  if(!localSentimentReview.value?.rows.includes(row)||editing.value||saving.value||processing.value||sourceEditing.value)return;
  const range=reviewLocation(displayText.value,row);
  if(!range)return;
  inspectLayer("sentiment");
  searchRange.value=range;
  revealAnnotation("sentiment",null,range.start);
  notice.value="已定位原句；仅供人工核对，未添加或保存标注。";
}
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
  adding.value=true;
  searchRange.value=range;
  revealAnnotation("ner",null,range.start);
  notice.value = "已定位本地候选。请检查原文和类别，手动添加后才能保存。";
}
function importEntityReview() {
  const review = entityReview.value;
  if (!review || saving.value || processing.value || (independentLocalReview.value && current.value?.snapshot?.layers?.ner?.status==="success")) return;
  const base=independentLocalReview.value ? combinedReviewDraft() : null;
  if (independentLocalReview.value && (editing.value || !base)) return;
  if (!editing.value) beginEditing("ner", {preferSavedSnapshot:!!base});
  if (!editing.value || draftLayers.value.ner) return;
  if (base) draftLayers.value=base;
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
  resetHistory();
  importedSpeech.value = {};
  editorLayerOpen.value=null;
  pickedReviewIssue.value=null;
  activeLayer.value = task;
  focusedIds.value = [];
  editSession++;
  conflictPending.value = false;
  conflictReviewed.value = true;
  draftBaseSnapshotId.value = current.value.currentSnapshotId;
  const saved = current.value.snapshot;
  const receipt = !preferSavedSnapshot && draftFromReceipt(current.value,candidate.value,{historical:isHistorical.value,canAnnotate:canAnnotate.value});
  const restoredReview=reviewFromSnapshot(current.value);
  const useSaved = !!saved && (preferSavedSnapshot || restoredReview?.sourceJobId===candidate.value?.id);
  const draft = receipt ? mergeCandidateDraft(current.value,candidate.value,receipt)
    : rawFromLayers(useSaved ? saved.layers : visibleLayers.value, displayText.value);
  reviewDraft.value=receipt?.reviewState || restoredReview;
  savedDraft = saved && (useSaved || !candidate.value || candidate.value.id === saved.jobId)
    ? draftSignature({layers:draft,review:reviewDraft.value}) : null;
  draftLayers.value = draft;
  editing.value = true;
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
    } else if (task === "paragraphs") {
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
    const result = { ...item, ...(task==="keywords"?{rank:index+1}:{}), itemId: `${task}-${index}`, spans };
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
const historyLocked=saving;
function resetHistory() {
  past.value = [];
  future.value = [];
}
function remember(task,group) {
  past.value.push({...captureEdit(draftLayers.value, task,group),review:reviewDraft.value?JSON.stringify(reviewDraft.value):null});
  if (past.value.length > 30) past.value.shift();
  future.value = [];
  actionError.value = "";
}
function travelHistory(redo) {
  if (sourceEditing.value) {
    if (editorBusy.value) return;
    const state = (redo ? sourceFuture : sourcePast).value.pop();
    if (state) {
      (redo ? sourcePast : sourceFuture).value.push(sourceState());
      Object.assign(editor,state);
    }
    return;
  }
  if (!editing.value || historyLocked.value) return;
  const edit = (redo ? future : past).value.pop();
  if (!edit) return;
  (redo ? past : future).value.push({...restoreEdit(draftLayers.value, edit),review:reviewDraft.value?JSON.stringify(reviewDraft.value):null});
  if(Object.hasOwn(edit,"review"))reviewDraft.value=edit.review?JSON.parse(edit.review):null;
  activeLayer.value = edit.task;

  focusedIds.value = [];
  clearSelection();
  actionError.value = "";
  notice.value = (redo ? "已重做" : "已撤销") + taskNames[edit.task] + "修改";
}
const segmented=ref(false),searchRange=ref(null)
function clearSelection(){
  searchRange.value=null
  window.getSelection()?.removeAllRanges()
}
watch([editing,displayRevisionId],clearSelection)
watch(activeLayer, task=>{
  pickedReviewIssue.value=null;
  if(!inlineTasks.includes(task))enabledLayers.value=[]
  else if(!enabledLayers.value.includes(task))inspectLayer(task)
  clearSelection()
})
function relabel(item,label){
  if(item.reviewOnly || reviewOverlay.value) return;
  if(historyLocked.value || isHistorical.value || !canAnnotate.value || processing.value)return
  if(!combinedItems.value.some(i=>i.task===item.task&&i.itemId===item.itemId))return
  const startedEditing=!editing.value
  if(startedEditing)beginEditing(item.task)
  if(!editing.value)return
  const index=draftItems(item.task).findIndex(i=>i.label===item.label && i.spans.some(s=>s.start===item.spans[0].start && s.end===item.spans[0].end))
  if(index<0){if(startedEditing)editing.value=false;actionError.value="条目已变化，请重新选择";return}
  if(!label && ['ner','errors'].includes(item.task)){
    remember(item.task)
    draftLayers.value[item.task].splice(index,1)
    return
  }
  if(!changeLabel(item.task,index,label)){if(startedEditing)editing.value=false;return}
  if(item.task==='errors')Object.assign(draftLayers.value.errors[index],{suggestion:item.suggestion,explanation:item.explanation})
}
function changeLabel(task, index, label) {
  const item = draftLayers.value[task][index];
  if (task === "ner" && draftLayers.value.ner.some((other, i) => i !== index &&
      other.itemText === item.itemText && other.occurrence === item.occurrence && other.label === label)) {
    actionError.value = "同一位置已有该实体标签。";
    return false;
  }
  remember(task);
  item.label = label;
  const span=draftItems(task)[index]?.spans?.[0];
  if(span)resolveEditedRange(span.start,span.end);
  return true;
}
function cancelDraft() {
  if (saving.value || !leaveDraft()) return;
  editing.value = false;
  conflictPending.value = false;
  conflictReviewed.value = true;
  editorLayerOpen.value = null;
  pickedReviewIssue.value = null;
  clearSelection();
  focusedIds.value = [];
  actionError.value = "";
}
async function saveAnnotation(automatic = false) {
  if (!current.value || primarySave.value.kind !== (automatic ? "candidate" : "manual")) return;
  if (!automatic) {
    const staleSpeech = Object.entries(importedSpeech.value).some(([task, origin]) => Object.hasOwn(draftLayers.value, task) &&
      (origin.revisionId !== current.value.currentRevisionId || origin.textHash !== current.value.revision?.textHash || !speechCards.value[task]?.inDraft));
    if (staleSpeech) { actionError.value = "原文或候选已变化，请重新核对逐句草稿。"; return; }
    if(reviewDraft.value&&(reviewDraft.value.revisionId!==current.value.currentRevisionId||
        reviewDraft.value.textHash!==current.value.revision?.textHash)){
      actionError.value="原文已修改，请重新生成候选后核对新版本。";return;
    }
  }
  if (!automatic && !reviewDraft.value && draftLayers.value.pos?.some(item => !item.label)) {
    actionError.value = "请补全词性，或撤销建立词性的操作。";
    activeLayer.value = "pos";
    return;
  }
  if (!conflictReviewed.value) {
    actionError.value = "请先核对最新原文及各层草稿，再确认保存。";
    return;
  }
  if (!automatic && savedDraft !== null && draftSignature({layers:draftLayers.value,review:reviewDraft.value}) === savedDraft) {
    notice.value = alreadySaved;
    return;
  }
  const publication=automatic?null:publishableLayers(draftLayers.value,displayText.value,reviewDraft.value);
  const count = automatic ? completedLayers.value : Object.keys(publication.layers).length;
  if ((count < Object.keys(taskNames).length || pendingReviewCount.value>0) && !allowPartial.value) {
    const suffix=publication?.omitted.length?"；未满足结构契约的层暂不提交："+publication.omitted.map(t=>taskNames[t]).join("、"):"";
    const remaining = pendingReviewCount.value ? `，仍有 ${pendingReviewCount.value} 处待核对` : "";
    if (!window.confirm(`本次保存 ${count} 个图层${remaining}${suffix}。保存为新快照？`)) return;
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
      userId: viewer,
      allowPartial: allowPartial.value,
    };
    if (automatic) body.candidateId = candidate.value.id;
    else {
      body.layers = publication.layers;
      body.baseSnapshotId = draftBaseSnapshotId.value;
      if (reviewDraft.value) {
        body.reviewState=JSON.parse(JSON.stringify(reviewDraft.value));
        if(candidate.value?.id===reviewDraft.value.sourceJobId)body.candidateJobId=candidate.value.id;
      } else if (candidate.value) body.candidateJobId = candidate.value.id;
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
      ? draftSignature({layers:rawFromLayers(fresh.snapshot.layers, fresh.revision.textBody),review:reviewFromSnapshot(fresh)})
      : null;
    current.value = fresh;
    actionError.value = "";
    conflictPending.value = false;
    if (changed) {
      resetHistory();
      candidate.value = null;
      historicalSnapshot.value = null;
      reviewDraft.value=null;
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
  if (destination === "appearance" || destination === "settings") {
    settingsTab.value = destination === "appearance" ? "appearance" : "general";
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
const overlayTasks = ['ner','pos','sentiment','intent','errors'];
const inlineTasks=Object.keys(taskNames)
const adding = ref(false);
watch([displayRevisionId, current, sourceEditing, isHistorical], () => { adding.value=false; });
function toggleAdding(){
  adding.value=!adding.value
  if(adding.value && !overlayTasks.includes(activeLayer.value)){adding.value=false;openManualLayer(activeLayer.value||"ner");}
}
function addInline(range,label){
  const task=activeLayer.value
  if(!adding.value || !task || historyLocked.value || processing.value || !canAnnotate.value || isHistorical.value)return
  const occurrence=positions(displayText.value,range.text).indexOf(range.start)
  if(occurrence<0||range.task!==task)return
  if(insightLayers.value[task]?.result?.items?.some(i=>i.label && i.spans.some(s=>s.start<range.end && range.start<s.end))){
    notice.value="选区内已有标注，请先显示对应的类别。"
    return
  }
  const startedEditing=!editing.value
  if(startedEditing)beginEditing(task)
  if(!editing.value)return
  const same=i=>i.spans.some(s=>s.start===range.start && s.end===range.end)
  const existing=draftItems(task).findIndex(same)
  if(existing>=0){
    if(!changeLabel(task,existing,label)){if(startedEditing)editing.value=false;return}
  }
  else if(task==='pos'){
    const index=draftItems('segmentation').findIndex(same)
    if(index<0){if(startedEditing)editing.value=false;actionError.value='词性需选中一个完整的分词。';return}
    remember(task)
    draftLayers.value.pos ??= draftLayers.value.segmentation.map((_,tokenIndex)=>({tokenIndex,label:''}))
    draftLayers.value.pos[index].label=label
  }else{
    remember(task)
    const item={itemText:range.text,occurrence,label}
    if(task==='errors')Object.assign(item,{suggestion:range.suggestion,explanation:range.explanation})
    const rows=draftLayers.value[task]??=[]
    rows.push(item)
    if(task==='sentiment'||task==='intent')rows.sort((a,b)=>positions(displayText.value,a.itemText)[a.occurrence]-positions(displayText.value,b.itemText)[b.occurrence])
  }
  resolveEditedRange(range.start,range.end);
  hiddenTags.value=[]
  clearSelection()
}
const enabledLayers = ref(["ner"]);
function inspectLayer(task) {
  activeLayer.value = task;
  enabledLayers.value = task ? [task] : [];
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
      ...JSON.parse(localStorage.getItem("smark.preferences") || "{}"),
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
      localStorage.setItem("smark.preferences", JSON.stringify(value));
    } catch {}
    document.documentElement.dataset.motion = value.reduceMotion
      ? "reduced"
      : "full";
  },
  { deep: true, immediate: true },
);
// Render-only review marks. Never add these rows to a saved/candidate layer,
 // analytics, exports or the assistant data source.
const reviewOverlay = computed(() => {
  const card = speechCards.value[activeLayer.value];
  return card && !card.inDraft && enabledLayers.value.includes(card.task) ? card : null;
});
const combinedItems = computed(() => reviewOverlay.value
  ? reviewOverlay.value.rows.filter(row => row.label !== null).map(row => ({
    task: reviewOverlay.value.task, reviewOnly: true, itemId: "review:" + reviewOverlay.value.task + ":" + row.start,
    itemText: row.itemText, label: row.label, spans: [{start: row.start, end: row.end, surfaceText: row.itemText}],
  }))
  : enabledLayers.value.filter(task => task !== "paragraphs").flatMap((task) =>
    (insightLayers.value[task]?.result?.items || [])
      .filter((item) => item?.spans?.length && (task!=="pos"||item.label) && !hiddenTags.value.includes(task+":"+item.label))
      .map((item) => ({ ...item, task })),
  ),
);
const processing = computed(
  () =>
    candidate.value && ["queued", "running"].includes(candidate.value.state),
);
const draftLayerCount = computed(() => Math.max(Object.keys(draftLayers.value).length, reviewDraft.value ? 1 : 0));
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
    const issues=reviewState.value?.tasks?.[task]?.issues;
    if(issues) {
      const pending=issues.filter(i=>!i.reviewed).length;
      return {task,reason:pending ? `已生成可编辑草稿 · ${pending} 处待核对` : "已人工核对",speech:true};
    }
    const speech = speechReviews.value[task];
    if (speech) return { task, reason: `部分候选·待核对：${speech.covered}/${speech.total} 句有候选，${speech.missing} 句未判定。`, speech: true };
    if (isLocalNoEvidence(layer)) return { task, reason: localNoEvidenceReason(task, layer) };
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
          { status: (reviewState.value?.tasks?.[task]?.issues.some(i=>!i.reviewed)||speechCards.value[task]?.inDraft && speechCards.value[task].missing) ? "review" : "success", result: { items: draftItems(task) } },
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
                : ".annotation-canvas",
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
const manualEditorItems=computed(()=>activeLayer.value ? (editing.value?draftItems(activeLayer.value):visibleLayers.value[activeLayer.value]?.result?.items||[]) : []);
const manualEditorRaw=computed(()=>activeLayer.value ? (editing.value?draftLayers.value[activeLayer.value]||[]:rawFromLayers(visibleLayers.value,displayText.value)[activeLayer.value]||[]) : []);
const manualEditorTokens=computed(()=>editing.value?draftLayers.value.segmentation||[]:rawFromLayers(visibleLayers.value,displayText.value).segmentation||[]);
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
function focusAnnotations(ids) {
  const match =
    combinedItems.value.find(
      (item) => item.task === activeLayer.value && ids.includes(item.itemId),
    ) || (!editing.value && combinedItems.value.find((item) => ids.includes(item.itemId)));
  if (match) {
    activeLayer.value = match.task;
    focusedIds.value = focusedIds.value[0] === match.itemId ? [] : [match.itemId];
  } else focusedIds.value = [];
}
const sourcePast = ref([]), sourceFuture = ref([]);
const vGrow = {
  mounted: growSource,
  updated: growSource,
};
function growSource(el) {
  if (CSS.supports("field-sizing","content")) return;
  el.style.height = "auto";
  el.style.height = (el.scrollHeight + 2) + "px";
}
function sourceState() { return {title: editor.title, text: editor.text}; }
let composingSource = false;
function beginComposition(event) {
  rememberSource(event);
  composingSource = true;
}
function rememberSource(event) {
  if (composingSource || (event.isComposing && event.type!=="compositionstart") || editorBusy.value) return;
  const last = sourcePast.value.at(-1);
  if (last && last.title===editor.title && last.text===editor.text) return;
  sourcePast.value.push(sourceState());
  if (sourcePast.value.length > 60) sourcePast.value.shift();
  sourceFuture.value = [];
}
function sourceKeys(event) {
  if (composingSource || event.isComposing) return;
  if (!(event.ctrlKey || event.metaKey) || !["z","y"].includes(event.key.toLowerCase())) return;
  event.preventDefault();
  event.stopPropagation();
  travelHistory(event.shiftKey || event.key.toLowerCase()==="y");
}
function startSourceEditing() {
  composingSource = false;
  sourcePast.value = [];
  sourceFuture.value = [];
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
    if (!Array.isArray(value.providers)) throw new Error("模型设置不完整，请重新加载。");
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
const saveEnabled = computed(() => {
  switch (primarySave.value.kind) {
    case "source": return editor.title.trim() !== editor.originalTitle || editor.text !== editor.originalText;
    case "manual": return savedDraft === null || savedDraft !== draftSignature({layers:draftLayers.value,review:reviewDraft.value});
    case "candidate": return true;
    default: return false;
  }
});
function saveCurrent() {
  if (!saveEnabled.value) return;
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

function guideAction(action){
  if(saving.value)return;
  if(["usage","appearance","model","shortcuts"].includes(action)){
    chatting.value=false;
    settingsTab.value=action;
    openSettings();
  }else if(["dashboard","library","statistics","jobs","collaboration"].includes(action)){
    navigate(action);
  }else if(action==="erd"||action==="developer"){
    window.open(action==="erd"?"/developer?view=erd":"/developer","_blank","noopener,noreferrer");
  }
}
function editFromChat(task){
  if(!canAssist.value||!Object.hasOwn(taskNames,task))return;
  if(!editing.value)beginEditing(task);
  activeLayer.value=task;
  chatting.value=false;
}
const chatting=ref(false), chatLoaded=ref(false), overText=ref(false);
watch(chatting,visible=>{if(visible)chatLoaded.value=true;});
const assistantAvailable=computed(()=>page.value==="workspace" && current.value && canAnnotate.value &&
  !isHistorical.value && !sourceEditing.value && !processing.value &&
  !current.value.archived && !conflictPending.value && conflictReviewed.value);
const canAssist=computed(()=>assistantAvailable.value && !saving.value);
const assistantLayers=computed(()=>editing.value?draftLayers.value:rawFromLayers(visibleLayers.value,displayText.value));
watch([()=>current.value?.id,()=>current.value?.currentRevisionId,()=>page.value],()=>{
  chatting.value=false;
  chatLoaded.value=false;
  overText.value=false;
});
async function applySuggestion({task,items,additional=[]},done){
  if(!canAssist.value){done?.(false,"当前状态暂不可直接保存，请在工作区核对。");return;}
  if(!editing.value)beginEditing(task);
  if(!editing.value){done?.(false,"请先在工作区进入编辑状态。");return;}
  const edits=[{task,items},...additional];
  const candidateLayers=JSON.parse(JSON.stringify(draftLayers.value));
  for (const edit of edits) {
    candidateLayers[edit.task]=JSON.parse(JSON.stringify(edit.items));
    if(edit.task==="segmentation")delete candidateLayers.pos;
  }
  if (savedDraft !== null && draftSignature({layers:candidateLayers,review:reviewDraft.value}) === savedDraft) {
    notice.value = alreadySaved;
    done?.(true, "");
    return;
  }
  remember(task,edits.map(edit=>edit.task));
  for (const edit of edits) {
    draftLayers.value[edit.task]=JSON.parse(JSON.stringify(edit.items));
    if(edit.task==="segmentation")delete draftLayers.value.pos;
  }
  activeLayer.value=task;
  hiddenTags.value=[];
  // The chat action explicitly saves the entire current layer set as a snapshot.
  allowPartial.value=true;
  const previous=current.value.currentSnapshotId;
  await saveAnnotation();
  done?.(current.value?.currentSnapshotId!==previous && !actionError.value,actionError.value);
}
watch([candidate,current,page],()=>{
  if(page.value!=="workspace"||editing.value||sourceEditing.value||isHistorical.value||processing.value||saving.value)return;
  const initial=draftFromReceipt(current.value,candidate.value,{canAnnotate:canAnnotate.value});
  if(initial) {
    const task=Object.keys(initial.reviewState.tasks)[0];
    beginEditing(task);
    if(editing.value)notice.value="候选已带入可编辑草稿，疑点可逐处核对或先保存现有结果。";
  }
},{flush:"post"});
</script>

<template>
  <div
    v-if="!stopped"
    class="workspace-app"
    :class="{ 'compact-mode': preferences.compact }"
  >
    <ToastStack :notice="notice" @received="notice = ''" />
    <UpdatesDialog ref="updates" :ready="!loading && !loadError" @explore="exploreUpdate"/>
    <AnnotationChat v-if="chatLoaded && assistantAvailable" v-show="chatting" :visible="chatting" :key="current.id" @configure="settingsTab='model'; openSettings()" :saving="saving" @reload="loadModelPreferences"
      :providers="modelPreferences.providers" :document="current" :provider="provider"
      :layers="assistantLayers" @action="guideAction" @edit-layer="editFromChat" @close="chatting=false" @apply="applySuggestion"/>
    <TopNavigation :can-assist="!!canAssist" @assist="chatting=true" @over="overText=$event"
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
      :workspace-read-state="meta ? 'ready' : loadError ? 'unavailable' : 'loading'"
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
              @manage-documents="navigate('library', 'unassigned')"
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

            <template v-if="loading"><Skeleton v-if="page!=='collaboration' && page!=='users'" :layout="page"/></template>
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

              <TextLibrary :initial-filter="libraryEntry" @purged="onPurged" @notice="notice=$event" @select="selectPreview"
                :jobs="jobs"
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

                  <h1>{{ current.title }}</h1>
                  <div class="workspace-meta">
                    <VersionDiff popup :job="!editing&&!isHistorical?candidate:null" :document-id="current.id" :snapshot="reportDocument.snapshot" :draft="editing || candidate && !isHistorical ? insightLayers : null"/>
                    <span>{{ Array.from((sourceEditing ? editor.text : displayText) || "").length }} 字符</span>
                    <small v-if="isHistorical || editing || sourceEditing" class="draft-pill">{{isHistorical ? currentState : sourceEditing ? '编辑原文' : reviewDraft ? reviewTitle : '人工校对'}}</small>

                  </div>
                </div>
                <div class="button-row">
                  <HoverCard v-if="candidate && !processing && !isHistorical && !sourceEditing &&
                    ['failed','partialFailure','interrupted'].includes(candidate.state)" :key="candidate.id" center label="查看标注失败">
                    <template #trigger><AppIcon name="errors" :size="19"/></template>
                    <template #default="{close}">
                      <div class="failure-panel">
                        <strong>{{ reviewState ? reviewTitle : Object.keys(speechReviews).length ? "部分候选待核对" : "标注未完成" }}</strong>
                        <button v-if="canAnnotate && !current.archived" class="btn btn-primary" @click="close(); if (!editing || leaveDraft()) { editing=false;showModel([current],candidate); }">重试失败层</button>
                        <div v-for="{task,reason,speech} in failedLayers" :key="task" class="failure-row">
                          <b>{{ speech ? '·' : '×' }}</b><strong>{{ taskNames[task] }}</strong><span>{{ reason }}
                            <button v-if="speech" type="button" class="text-action" @click="close();selectWorkbenchLayer(task)">逐句查看</button>
                          </span>
                        </div>
                        <p v-if="reviewState" class="caption">候选已可编辑，自动严格校验未通过的原始状态仍保留，可核对或补跑。</p>
                        <p v-if="!failedLayers.length">{{ jobFailureSummary(candidate) }}</p>
                        <details v-if="entityReview || independentLocalReview || localBlockEntities.length || modelAssertionDrafts.length || localSentimentReview || roleOccurrenceDrafts.length">
                          <summary>核对候选</summary>
                          <p v-if="entityReview" class="caption mt-2 mb-0">
                            <span v-if="entityReview.retainedFromPreviousAttempt">
                              本次重试未得出新候选，保留重试前的 {{ entityReview.rows.length }} 条实体候选，仍需核对。
                            </span>
                            <span v-else-if="entityReview.source === 'local'">
                              模型返回的实体均未通过校验。本地有 {{ entityReview.rows.length }} 条候选，需逐条核对。
                            </span>
                            <span v-else>命名实体未标全，已定位 {{ entityReview.rows.length }} 条。<span
                              v-if="entityReview.rejected">另有 {{ entityReview.rejected }} 条未通过校验。</span></span>
                            <button type="button" class="text-action" :disabled="!!independentLocalReview && !combinedReviewDraft()" @click="importEntityReview">带入草稿并补标</button>
                          </p>
                          <details v-if="independentLocalReview" class="layer-failures">
                            <summary>另看本地独立候选（{{ independentLocalReview.rows.length }} 条）</summary>
                            <p>远端返回了原文中不存在的实体，命名实体层未通过。下列是本地程序的另一组建议，不代表模型认可或标注正确。</p>
                            <ul><li v-for="r in independentLocalReview.rows" :key="[r.start,r.end,r.label].join(':')">{{ r.itemText }} · {{ entityNames[r.label] }} · 第 {{ r.occurrence+1 }} 处</li></ul>
                            <p v-if="!combinedReviewDraft()">已有实体结果或其他层存在差异，仅供比较，不覆盖。</p>
                            <button v-else type="button" class="text-action" @click="importIndependentNer">带入本地候选草稿（保留已保存的其他层）</button>
                          </details>
                          <details v-if="localBlockEntities.length" class="layer-failures">
                            <summary>未完成分块的本地候选（{{ localBlockEntities.length }} 条，待核对）</summary>
                            <p class="caption">仅定位原文，未自动添加。无法确认该分块是否还有遗漏。</p>
                            <div v-for="row in localBlockEntities" :key="[row.start,row.end,row.label].join(':')">
                              <span>{{ row.itemText }} · {{ entityNames[row.label] || row.label }} · 第 {{ row.occurrence + 1 }} 处</span>
                              <button type="button" class="text-action" @click="locateBlockEntity(row)">定位原文</button>
                            </div>
                          </details>
                          <details v-if="localSentimentReview" class="layer-failures">
                            <summary>情感逐句核对（{{ localSentimentReview.suggested }} 条建议 · {{ localSentimentReview.unresolved }} 条待补标）</summary>
                            <p class="caption">情感层仍未通过。以下仅供人工核对，待补标句不等同于中性；没有自动添加或保存任何结果。</p>
                            <div v-for="row in localSentimentReview.rows" :key="'sentiment:'+row.start">
                              <strong>{{ row.label===null?'待补标':(labelNames[row.label] || row.label)+'建议' }}</strong>
                              <p class="caption">{{ row.itemText }}</p>
                              <button type="button" class="text-action" @click="close();locateSentimentReview(row)">定位原文</button>
                            </div>
                          </details>
                          <details v-if="roleOccurrenceDrafts.length" class="layer-failures">
                            <summary>角色出现位置核对（{{ roleOccurrenceDrafts.length }} 条失败候选）</summary>
                            <p class="caption">这些只是原文字面出现位置，不是已确认的关系、事件或角色组合。引证外位置尤其不能直接当作证据；没有自动选定、添加或保存。</p>
                            <div v-for="(row,rowIndex) in roleOccurrenceDrafts" :key="row.task+':'+rowIndex">
                              <strong>{{ taskNames[row.task] }} · {{ row.label }} · {{ failureHints[row.reason] || '位置需人工核对' }}</strong>
                              <p class="caption">原文引证 {{ row.citation.start+1 }}–{{ row.citation.end }}：{{ row.citation.itemText }}</p>
                              <div v-for="role in row.roles" :key="role.role+':'+role.index">
                                <span>{{ roleOccurrenceNames[role.role] }}：{{ role.itemText }} · {{ roleOccurrenceKinds[role.kind] }}</span>
                                <ul>
                                  <li v-for="option in role.options" :key="option.start">
                                    原文第 {{ option.occurrence+1 }} 处 · {{ option.start+1 }}–{{ option.end }} · {{ option.inCitation?'引证内':'引证外' }}
                                    <button type="button" class="text-action" @click="close();locateRoleOccurrence(row,role,option)">定位原文</button>
                                  </li>
                                </ul>
                                <p v-if="role.omitted" class="caption">还有 {{ role.omitted }} 处未展示（共 {{ role.optionCount }} 处）。</p>
                              </div>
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

                        </details>
                      </div>
                    </template>
                  </HoverCard>
                  <HoverCard :key="current.id" center label="版本历史">
                    <h2>更改历史</h2>
                    <template v-if="candidate && !isHistorical">
                      <strong>{{ currentState }}</strong>
                      <p v-if="fallbackNote" class="caption">本地补全 · {{ fallbackNote }}</p>
                      <details v-if="entityComparison?.count">
                        <summary>待核对的本地实体 · {{ entityComparison.count }}</summary>
                        <p v-for="row in entityComparison.rows" :key="[row.start,row.end,row.label].join(':')">{{row.itemText}} · {{entityNames[row.label]}} [{{row.start}}, {{row.end}})</p>
                      </details>
                    </template>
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


              <div
                class="annotation-workspace immersive-workspace"

              >

                <section
                  class="editor-surface card"
                  :class="{
                    'paper-parchment': preferences.paper === 'parchment',
                  }"
                >
                  <div class="editor-toolbar">
                    <div class="tool-group">
                      <button class="tool-button" :disabled="historyLocked || !(sourceEditing ? sourcePast : past).length"
                        aria-keyshortcuts="Control+z Meta+z" title="撤销" aria-label="撤销" @click="travelHistory(false)"><AppIcon name="undo"/></button>
                      <button class="tool-button" :disabled="historyLocked || !(sourceEditing ? sourceFuture : future).length"
                        aria-keyshortcuts="Control+Shift+z Meta+Shift+z" title="重做" aria-label="重做" @click="travelHistory(true)"><AppIcon name="redo"/></button>
                    </div>
                    <div class="tool-group">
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
                        v-if="!editing"
                        class="tool-button" :aria-pressed="sourceEditing"
                        :disabled="
                          saving ||
                          editing ||
                          processing ||
                          isHistorical ||
                          current.archived ||
                          current.permissions?.editSource === false
                        "
                        title="编辑原文" aria-label="编辑原文" @click="sourceEditing ? cancelSourceEditing() : startSourceEditing()"
                      >
                        <AppIcon name="pen" :size="18"/></button
                      ><button v-if="!sourceEditing" type="button" class="tool-button"
                        title="语义分段" aria-label="语义分段" :aria-pressed="segmented" @click="segmented = !segmented">
                        <AppIcon name="paragraphs" :size="18"/></button>
                      <button v-if="!sourceEditing && canAnnotate && !current.archived" :disabled="saving || processing || isHistorical" class="tool-button" aria-label="新增标注" title="新增标注" :aria-pressed="adding" @click="toggleAdding"><AppIcon name="plus"/></button
                      >
                      <div v-if="editing || (candidate && (saving || primarySave.kind === 'candidate'))"
                        class="save-context">

                        <label v-if="pendingReviewCount || (editing ? draftLayerCount : completedLayers) < Object.keys(taskNames).length"
                          class="caption checkbox-label">
                          <input v-model="allowPartial" type="checkbox" :disabled="saving" />
                          {{ editing ? (pendingReviewCount ? "保存现有标注和待核对记录" : "保存现有标注") : "保存成功层" }}
                        </label>
                        <label v-if="editing && !conflictReviewed" class="caption checkbox-label">
                          <input v-model="conflictReviewed" type="checkbox" />已核对最新原文
                        </label>
                      </div>
                      <SaveMenu :disabled="!saveEnabled" :key="current.id" :busy="saving || (sourceEditing && editorBusy)"
                        :editing="editing || sourceEditing"
                        :export-base="exportBase" @save="saveCurrent" @discard="discardChanges"
                        @notice="notice = $event" />
                    </div>
                  </div>

                  <div v-if="sourceEditing" class="source-edit-area document-page" @keydown="sourceKeys" @beforeinput="rememberSource"
                    @compositionstart="beginComposition" @compositionend="composingSource=false">
                    <input
                      v-model="editor.title"
                      :disabled="editorBusy"
                      class="inline-title"
                      aria-label="文本标题"
                      maxlength="200"
                    /><textarea
                      v-model="editor.text"
                      :disabled="editorBusy"
                      class="inline-source-editor" v-grow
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
                    :class="{ 'scanning-page': processing, 'drop-active': overText && canAssist }"
                  >
                    <div class="document-running-label" v-if="processing">
                      <span class="loading-indicator"></span>正在分析 ·
                      已返回图层实时呈现
                    </div>
                    <p v-if="reviewState && uncertainRanges.length" class="caption">待复核处以黄色标出，仅显示当前图层的疑点。{{ uncertainRanges.length }} 处待核对 · {{ activeReviewIssues.length-uncertainRanges.length }} 处已核对。</p>
                    <p v-else-if="reviewOverlay" class="caption">部分候选·待核对：虚线标出 {{ reviewOverlay.covered }} 句有候选的位置，未标出的句子不代表中性或无意图。</p>
                    <AnnotationCanvas
                      :text="displayText"
                      :editable="!reviewOverlay && canAnnotate && !historyLocked && !isHistorical && !current.archived && !processing" @relabel="relabel"
                      :items="combinedItems" :review-scope="uncertainRanges.length>0" :uncertainty-ranges="uncertainRanges" @review-point="reviewPoint"
                      :breaks="visualBreaks"
                      :selectable="!reviewOverlay && adding && overlayTasks.includes(activeLayer) && !saving" :task="activeLayer" @add="addInline"
                      :focused-item="focusedIds[0]"
                      :focus-range="searchRange || sourceEvidence"
                      :preferences="preferences"
                      :reveal-key="
                        preferences.reduceMotion
                          ? ''
                          : `${current.id}-${displayRevisionId}`
                      "

                      @focus="focusAnnotations"
                    />
                  </div>
                  <div class="annotation-actions" v-if="editing || sourceEditing || (candidate && !processing && !isHistorical && completedLayers)">
                  <p v-if="actionError" class="inline-error mb-0 px-3" role="status">{{ actionError }}</p>
                  </div>
                </section>
                <ExtractionRail v-model:hidden="hiddenTags"
                  :show-report="!candidate && !editing && Boolean(reportDocument.snapshot)"
                  @report="viewFrequencies"
                  :tasks="inlineTasks"

                  :layers="insightLayers" :speech-cards="speechCards" @import-speech="importSpeechReview"
                  @locate-speech="locateSpeechRow" @label-gap="labelSpeechGap"
                  side="right"
                  @activate="selectWorkbenchLayer" @edit-layer="openManualLayer"
                  :review-tasks="reviewState?.tasks" :editable="canAnnotate && !isHistorical && !current.archived && !processing && !sourceEditing"
                  :active-task="activeLayer"
                  :job-state="editing ? null : candidate?.state"
                  :selected-tasks="effectiveTasks"
                  :source="currentState"
                  @focus="focusInsight"
                >
                  <template #editor>
                    <LayerReviewEditor v-if="activeManualEditor" :key="(current?.id||'')+':'+(current?.currentRevisionId||'')+':'+activeLayer" :task="activeLayer" :text="displayText"
                      :items="manualEditorItems" :raw="manualEditorRaw" :segmentation="manualEditorTokens"
                      :issues="activeReviewIssues" :picked-issue="pickedReviewIssue"
                      :editable="canAnnotate && !isHistorical && !current.archived && !saving" :editing="editing"
                      @edit="openManualLayer(activeLayer)" @replace="replaceLayerRows" @locate="locateReviewRange" @confirm="confirmReviewIssue"/>
                  </template>
                </ExtractionRail>
                <DocumentInsights
                  :graph-focus="graphFocus"
                  v-if="!sourceEditing"
                  :layers="insightLayers"
                  :source="currentState"
                  :text="displayText"
                  :active-task="activeLayer"
                  @focus="focusInsight"
                />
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
            <div class="settings-links"><a href="/" target="_blank">Smark · v{{version}}</a><span role="status" v-if="settingsBusy">保存中</span><a href="https://github.com/Ceeyu-iooi/Smark" aria-label="GitHub 项目主页" target="_blank" rel="noopener"><svg width="18" viewBox="0 0 16 16"><path fill="currentColor" d="M8 0a8 8 0 0 0-2.5 15.6c.4.1.55-.17.55-.39v-1.5c-2.23.48-2.7-.95-2.7-.95-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.88.87 2.34.66.07-.52.28-.87.51-1.07-1.78-.2-3.65-.89-3.65-3.96 0-.88.32-1.59.83-2.15-.08-.2-.36-1.02.08-2.12 0 0 .68-.22 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.52.56.83 1.27.83 2.15 0 3.08-1.87 3.75-3.66 3.95.29.25.55.74.55 1.5v2.2c0 .22.15.49.55.39A8 8 0 0 0 8 0"/></svg></a></div><label class="settings-search"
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

            <div v-if="settingsTab === 'general'" class="settings-fields account-general">
              <section aria-labelledby="account-section-title">
                <h4 id="account-section-title">账户</h4>
                <AvatarPicker/>
                <div class="settings-row account-detail">
                  <strong>{{sessionUser?.authEnabled?'当前会话':'本机单人模式'}}</strong>
                  <button v-if="sessionUser?.authEnabled" :disabled="accountBusy" type="button"
                    class="button secondary" @click="switchAccount">退出登录</button>
                </div>
              </section>
              <section aria-labelledby="workspace-section-title">
                <h4 id="workspace-section-title">工作区</h4>
                <div class="settings-row account-detail">
                  <strong>当前模型</strong>
                  <ModelPicker v-model="provider" :providers="modelPreferences.providers" @configure="settingsTab = 'model'"/>
                </div>
                <div class="settings-row account-detail">
                  <strong>开发者中心</strong>
                  <a class="button secondary" href="/developer" aria-label="打开开发者中心">打开</a>
                </div>
              </section>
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
