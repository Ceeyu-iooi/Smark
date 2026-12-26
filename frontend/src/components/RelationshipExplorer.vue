<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import predicates from '../../../agent/predicates.json'
function category(label){
  return Object.entries(predicates).find(([,values])=>values.split('|').includes(label))?.[0]
}
function eventFacts(item){
  const role=key=>(item.roles?.[key]||[]).map(entry=>entry.itemText)
  const people=role('subject').concat(role('object').filter(name=>items('ner').some(e=>e.label==='PERSON'&&e.itemText===name)))
  return Object.entries({时间:role('time'),地点:role('location'),参与者:people,起因:role('cause'),经过:[item.itemText],结果:role('result')})
    .map(([label,words])=>({label,text:[...new Set(words)].join('、')||'未标明'}))
}
// An entity shared by two events is an association, not a causal claim.
function associations(){
  const last=new Map(),links=[]
  events.value.forEach(({item},i)=>{
    const connected=new Set()
    for(const role of ['subject','object','location']){
      for(const {itemText} of item.roles?.[role]||[]){
        const j=last.get(itemText)
        if(j!=null&&j!==i&&!connected.has(j)){
          connected.add(j)
          links.push({id:'shared-'+i+'-'+j,from:'event-'+j,to:'event-'+i,
            shared:true,count:1,label:'共同提及 · '+itemText,caption:itemText,title:'共同提及 · '+itemText,
            entries:[...eventModel.value.nodes[j].entries,...eventModel.value.nodes[i].entries]})
        }
        last.set(itemText,i)
      }
    }
  })
  return links
}
import { entityNames } from "../api.js";
import {
  relationshipGraph, orderedEvents, eventContext, assertionSourceContext, directedRelationships, judgmentIndex, judgmentLink, judgmentSharedNames,
} from "../graphPresentation.js";
import { workspaceDiagram } from "../archifyWorkspace.js";

const props = defineProps({ layers: Object, text: String, activeTask: String, graphFocus: Object });
const emit = defineEmits(["focus"]);
const tab = ref("events"), selection = ref(null), template = ref(""), loadError = ref(false);
const frame = ref(null), panel = ref(null), detailPosition = ref(null);
const closeButton = ref(null), evidence = ref(null);
const expanded = ref(false), expandButton = ref(null);
const listMode = ref(null);
const tones = { PERSON: "person", LOCATION: "place", ORGANIZATION: "organization", MONEY: "rose", TIME: "amber" };
function toggleView() {
  const viewer = panel.value;
  closeEvidence();
  // Keep the iframe mounted so zoom and pan survive both transitions.
  viewer.close();
  if (expanded.value) viewer.show();
  else viewer.showModal();
  expanded.value = viewer.matches(":modal");
  expandButton.value.focus({ preventScroll: true });
}
function dismiss(event) {
  if (event.defaultPrevented) return;
  if (active.value) closeEvidence(true);
  else if (expanded.value) toggleView();
  else return;
  event.preventDefault();
  event.stopPropagation();
}
function locate(entry) {
  if (expanded.value) toggleView();
  else closeEvidence();
  emit("focus", { task: entry.task, itemId: entry.itemId, locateSource: true });
}
let drag;
let evidenceTrigger;
const theme = ref(document.documentElement.dataset.theme || "light");
const reduced = ref(document.documentElement.dataset.motion === "reduced");
const narrowScreen = window.matchMedia("(max-width: 640px)");
const narrow = ref(narrowScreen.matches);
const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
const observer = new MutationObserver(syncPreferences);
function syncPreferences() {
  narrow.value = narrowScreen.matches;
  theme.value = document.documentElement.dataset.theme || "light";
  reduced.value = document.documentElement.dataset.motion === "reduced" || motion.matches;
}
const items = task => props.layers?.[task]?.status === "success"
  ? props.layers[task].result.items : [];
const events = computed(() => orderedEvents(items("events")));
const characters = computed(() => Array.from(props.text || ""));
const graph = computed(() => relationshipGraph(items("relations"), items("ner"), characters.value));
const relationships = computed(() => directedRelationships(graph.value.edges));
const judgments = computed(() => ({
  events: judgmentIndex(items("events"), "events"),
  relations: judgmentIndex(graph.value.edges, "relations"),
}));
const sources = computed(() => judgments.value[tab.value==='shared'?'events':tab.value].sources);
const sharedNames = computed(() => judgmentSharedNames(graph.value.edges));
const sharedNameNote = "同名节点按原文称谓合并，不能据此确认是同一人。";
const relationModel = computed(() => {
  const firstMention = new Map();
  for (const item of items("ner"))
    if (!firstMention.has(item.itemText)) firstMention.set(item.itemText, item);
  const eventNames = events.value.map(({ item }) => ({
    item, names: new Set(Object.values(item.roles || {}).flat().map(role => role.itemText)),
  }));
  const ids = new Map(graph.value.nodes.map((node, i) => [node.id, "entity-" + i]));
  return {
    title: "实体关系图", narrow: narrow.value,
    nodes: graph.value.nodes.map(node => ({
      id: ids.get(node.id), label: node.name,
      kind: entityNames[node.label] || "关系端点", glyph: node.label || "ENDPOINT", tone: tones[node.label] || "blue",
      sublabel: (entityNames[node.label] || "关系端点") + (node.facts.length ? " · " + node.facts.length + " 条" : ""),
      sharedName: sharedNames.value.has(node.name),
      entries: [
        ...node.facts.map(fact => ({ title: fact.text, task: "relations", itemId: fact.itemId })),
        ...node.evidence.map(text => ({ title: "原文提及", text })),
        ...(firstMention.has(node.name)
          ? [{ title: "首处实体标注", task: "ner", itemId: firstMention.get(node.name).itemId }] : []),
      ],
    })),
    links: relationships.value.map((edge, i) => {
      const from = edge.subject.itemText, to = edge.object.itemText;
      const related = eventNames.filter(({ names }) => from !== to && names.has(from) && names.has(to));
      return {
        id: "relation-" + i, from: ids.get(from), to: ids.get(to), label: edge.label, count: edge.records.length,
        ...judgmentLink(edge, judgments.value.relations.byId),
        title: from + " → " + to,
        entries: [
          ...edge.records.map(item => ({
            title: item.subject.itemText + " → " + item.object.itemText + " · " + item.label,
            text: item.itemText, task: "relations", itemId: item.itemId, showContext: true,
          })),
          ...related.map(({ item }) => ({
            title: "共同提及 · " + item.label, text: item.itemText, task: "events", itemId: item.itemId, showContext: true,
          })),
        ],
      };
    }),
  };
});
const eventModel = computed(() => ({
  title: "事件时间轴", timeline: true, narrow: narrow.value,
  nodes: events.value.map(({ item, value, timestamp }, i) => ({
    id: "event-" + i, label: item.label, sublabel: value,
    timestamp, dated: timestamp !== null, kind: timestamp === null ? "日期待定" : "日期明确",
    glyph: timestamp === null ? "UNKNOWN" : "EVENT",
    tone: judgments.value.events.byId.get(item.itemId)?.tone ?? (timestamp === null ? "amber" : "teal"),
    tag: item.roles?.subject?.map(role => role.itemText).join("、"),
    entries: [{
      title: value, text: item.itemText, task: "events", itemId: item.itemId,
      context: eventContext(characters.value, item),
      facts: eventFacts(item),
    }],
  })),
  links: events.value.slice(1).flatMap(({ timestamp }, i) => {
    if (timestamp === null) return [];
    const sameDay = events.value[i].timestamp === timestamp;
    return [{ id: "sequence-" + i, from: "event-" + i, to: "event-" + (i + 1), sameDay,
      label: sameDay ? "同日 · 按原文排列" : "日期先后" }];
  }),
}));
const sharedModel=computed(()=>({title:'事件关系图',isolatedLabel:'未关联的事件',narrow:narrow.value,nodes:eventModel.value.nodes,links:associations()}))
const model = computed(() => tab.value === "events" ? eventModel.value : tab.value==='shared'?sharedModel.value:relationModel.value);
// A readable alternative for narrow viewports, dense graphs and keyboard-only review.
const rows = computed(() => tab.value === "events" ? eventModel.value.nodes
  : [...model.value.links, ...model.value.nodes]);
const showList = computed(() => listMode.value ?? (narrow.value || model.value.nodes.length > 24 || model.value.links.length > 18));
function toggleList() {
  closeEvidence();
  listMode.value = !showList.value;
}
function openRow(event, row) {
  evidenceTrigger = event.currentTarget;
  selection.value = row.id;
  const bounds = event.currentTarget.getBoundingClientRect();
  const outer = panel.value.getBoundingClientRect();
  detailPosition.value = { top: bounds.bottom - outer.top + 4 + "px", left: "12px" };
  nextTick(() => {
    placeEvidence(bounds.left - outer.left + 12, bounds.bottom - outer.top + 4);
    if (!event.detail) closeButton.value?.focus({ preventScroll: true });
  });
}
const rendered = computed(() => {
  if (!template.value || !model.value.nodes.length) return {source: '', error: false};
  try { return {source: workspaceDiagram(template.value, model.value, theme.value, reduced.value), error: false}; }
  catch { return {source: '', error: true}; }
});
const source = computed(() => rendered.value.source);
const entries = computed(() => [...model.value.nodes, ...model.value.links]);
const active = computed(() => entries.value.find(entry => entry.id === selection.value));
// Scope is chosen only after the viewer opens an evidence card. Resolve
// the very same result by task and ID, not from the names drawn in the graph.
const assertionItems = computed(() => Object.fromEntries(["relations", "events"].map(task =>
  [task, new Map(items(task).map(item => [item.itemId, item]))])));
const evidenceRows = computed(() => active.value?.entries?.map(entry => {
  const item = assertionItems.value[entry.task]?.get(entry.itemId);
  return {
    ...entry, category: entry.task==="relations"?category(item?.label):null, source: judgments.value[entry.task]?.byId.get(entry.itemId),
    sourceContext: entry.showContext ? assertionSourceContext(characters.value, item) : null,
  };
}));
watch(() => props.layers, () => {
  closeEvidence();
  if (!model.value.nodes.length) tab.value = events.value.length ? "events" : "relations";
}, { immediate: true });
watch(() => props.activeTask, task => {
  if (["events", "relations"].includes(task)) chooseTab(task);
}, { immediate: true });
watch(() => props.graphFocus, focus => {
  if (!focus || !["events", "relations"].includes(focus.task)) return;
  chooseTab(focus.task);
  detailPosition.value = { top: "64px", left: "12px" };
  selection.value = (focus.task === "relations" ? model.value.links : model.value.nodes)
    .find(entry => entry.entries?.some(item => item.task === focus.task && item.itemId === focus.itemId))?.id;
  nextTick(() => { placeEvidence(panel.value?.clientWidth - 372, 64); highlightSelection(true); });
});
function chooseTab(value) {
  if (value === tab.value) return;
  tab.value = value;
  closeEvidence();
}
function closeEvidence(restoreFocus = false) {
  if (selection.value) frame.value?.contentWindow?.Archify?.focus?.clear({ preserveView: true, updateUrl: false });
  selection.value = null;
  detailPosition.value = null;
  if (restoreFocus && evidenceTrigger?.isConnected) evidenceTrigger.focus({ preventScroll: true });
  evidenceTrigger = null;
}
function placeEvidence(left, top) {
  const outer = panel.value, popup = evidence.value;
  if (!outer || !popup) return;
  const clamp = (value, maximum) => Math.max(8, Math.min(value, maximum - 8));
  detailPosition.value = {
    left: clamp(left, outer.clientWidth - popup.offsetWidth) + "px",
    top: clamp(top, outer.clientHeight - popup.offsetHeight) + "px",
  };
}
function startDrag(event) {
  if (event.button !== 0 || event.target.closest("button")) return;
  const outer = panel.value.getBoundingClientRect(), bounds = evidence.value.getBoundingClientRect();
  drag = { id: event.pointerId, left: bounds.left - outer.left, top: bounds.top - outer.top, x: event.clientX, y: event.clientY };
  event.currentTarget.setPointerCapture(event.pointerId);
  event.preventDefault();
}
function moveDrag(event) {
  if (drag?.id === event.pointerId)
    placeEvidence(drag.left + event.clientX - drag.x, drag.top + event.clientY - drag.y);
}
function finishDrag() { drag = null; }
function moveEvidenceByKey(event) {
  const deltas = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };
  if (event.target !== event.currentTarget || !deltas[event.key]) return;
  event.preventDefault();
  const popup = evidence.value.getBoundingClientRect(), outer = panel.value.getBoundingClientRect();
  const [x, y] = deltas[event.key];
  placeEvidence(popup.left - outer.left + x, popup.top - outer.top + y);
}
function highlightSelection(reveal = false) {
  const doc = frame.value?.contentDocument;
  if (!doc) return;
  for (const entry of doc.querySelectorAll(".ws-node[data-selected], .ws-predicate[data-selected]")) entry.removeAttribute("data-selected");
  if (!active.value) return;
  const id = active.value.id;
  // The selectors use local sequential IDs, never text from the document.
  const target = doc.querySelector('.ws-node[data-node-id="' + id + '"], [data-workspace-edge="' + id + '"]');
  target?.setAttribute("data-selected", "");
  if (!reveal || !target) return;
  const viewer = frame.value.contentWindow.Archify;
  const ids = active.value.from ? [active.value.from, active.value.to] : [id];
  viewer?.view?.reveal(ids, { reason: "focus" });
}
watch(selection, () => highlightSelection());
function bindViewer() {
  const viewer = frame.value;
  const doc = viewer?.contentDocument;
  if (!doc) return;
  doc.documentElement.dataset.theme = theme.value;
  if (reduced.value) doc.documentElement.dataset.motion = "still";
  highlightSelection(true);
  const open = event => {
    if (doc.querySelector('[data-just-panned="true"], svg[data-route-picking]')) return;
    if (event.type === "keydown" && !["Enter", " "].includes(event.key)) return;
    const target = event.target.closest("[data-workspace-edge], [data-relationship-hit-key], svg [data-node-id]");
    const id = target?.dataset.workspaceEdge || target?.dataset.relationshipId || target?.dataset.nodeId;
    if (!id) {
      if (event.type === "click" && event.target.closest(".diagram-container > svg")) closeEvidence();
      return;
    }
    if (!entries.value.some(entry => entry.id === id && entry.entries?.length)) return;
    if (event.type === "keydown") event.preventDefault();
    if (target.hasAttribute("data-workspace-edge")) {
      event.stopPropagation();
      viewer.contentWindow.Archify?.focus?.inspectRelationshipById(id, { toggle: false, updateUrl: false });
    }
    evidenceTrigger = target;
    const bounds = target.getBoundingClientRect();
    const outer = panel.value.getBoundingClientRect();
    const iframe = viewer.getBoundingClientRect();
    const x = event.type === "click" && event.detail ? event.clientX : bounds.left + bounds.width / 2;
    const y = event.type === "click" && event.detail ? event.clientY : bounds.bottom;
    const offset = iframe.left - outer.left + x;
    detailPosition.value = {
      left: Math.round(Math.max(12, offset + 372 < outer.width ? offset + 16 : offset - 364)) + "px",
      top: Math.round(iframe.top - outer.top + Math.max(12, Math.min(y + 12, iframe.height - 360))) + "px",
    };
    selection.value = id;
    nextTick(() => {
      if (selection.value !== id || !detailPosition.value) return;
      placeEvidence(parseFloat(detailPosition.value.left), parseFloat(detailPosition.value.top));
      if (event.type === "keydown") closeButton.value?.focus({ preventScroll: true });
    });
  };
  doc.addEventListener("click", open, true);
  doc.addEventListener("keydown", open, true);
  doc.addEventListener("keydown", event => {
    if (event.key === "Escape" && (active.value || event.target.closest("svg"))) dismiss(event);
  }, true);
  doc.addEventListener("keydown", event => {
    if (event.key === "Escape") dismiss(event);
  });
}
let pending;
const panelObserver = new ResizeObserver(() => {
  if (detailPosition.value) placeEvidence(parseFloat(detailPosition.value.left), parseFloat(detailPosition.value.top));
});
watch(panel, viewer => {
  panelObserver.disconnect();
  if (viewer) panelObserver.observe(viewer);
  else expanded.value = false;
});
watch(evidence, (viewer, previous) => {
  if (previous) panelObserver.unobserve(previous);
  if (viewer) panelObserver.observe(viewer);
});
// Do not download and parse the architecture runtime for an empty document or a list-only session.
watch(() => model.value.nodes.length > 0 && !showList.value, visible => {
  if (visible && !template.value && !pending && !loadError.value) loadTemplate();
}, { immediate: true });
onMounted(() => {
  syncPreferences();
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-motion"] });
  narrowScreen.addEventListener("change", syncPreferences);
  motion.addEventListener("change", syncPreferences);
});
async function loadTemplate() {
  loadError.value = false;
  pending = new AbortController();
  const timeout = setTimeout(() => pending.abort(), 12000);
  try {
    const response = await fetch("/reference/diagrams/system-architecture.html", {signal: pending.signal});
    if (!response.ok) throw new Error("viewer unavailable");
    const documentText = await response.text();
    if (!documentText.includes('name="generator" content="archify')) throw new Error("viewer invalid");
    template.value = documentText;
  } catch { loadError.value = true; }
  finally { clearTimeout(timeout); pending = null; }
}
onUnmounted(() => {
  pending?.abort();
  observer.disconnect();
  panelObserver.disconnect();
  narrowScreen.removeEventListener("change", syncPreferences);
  motion.removeEventListener("change", syncPreferences);
});
</script>

<template>
  <dialog open aria-label="关系与事件" v-if="events.length || graph.nodes.length" ref="panel" class="surface relationship-panel evidence-explorer archify-workspace" @keydown.esc="dismiss" @cancel.prevent="toggleView">
    <header class="panel-toolbar">
      <h3>关系与事件</h3>
      <div class="nav nav-pills graph-tabs" aria-label="图谱视图">
        <button class="nav-link" :class="{ active: tab === 'events' }" :aria-pressed="tab === 'events'" @click="chooseTab('events')">事件时间轴 <span class="badge">{{ events.length }}</span></button>
        <button v-if="events.length" class="nav-link" :class="{active:tab==='shared'}" :aria-pressed="tab==='shared'" @click="chooseTab('shared')">事件关系图 <span class="badge">{{sharedModel.links.length}}</span></button>
        <button class="nav-link" :class="{ active: tab === 'relations' }" :aria-pressed="tab === 'relations'" @click="chooseTab('relations')">实体关系图 <span class="badge">{{ graph.nodes.length }}</span></button>
      </div>
      <button v-if="model.nodes.length" type="button" class="graph-expand" :aria-pressed="showList" @click="toggleList">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <path :d="showList ? 'M10 6H4v5h6zM20 14h-6v5h6zM10 8h7v6' : 'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11'"/>
        </svg>{{ showList ? "图谱" : "列表" }}
      </button>
      <button ref="expandButton" type="button" class="graph-expand" :aria-pressed="expanded" @click="toggleView">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path :d="expanded ? 'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6' : 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6'" />
        </svg>
        {{ expanded ? "退出全屏" : "全屏" }}
      </button>
    </header>
    <div v-if="sources.length" class="judgment-sources" role="group" aria-label="文书标注来源">
      <span v-for="source in sources" :key="source.name" class="judgment-tag" :class="source.tone">
        {{ source.name }} <span>{{ source.count }}</span>
      </span>
      <span v-if="tab === 'events'" class="judgment-note">时间顺序不代表因果关系</span>
      <span v-else-if="tab==='shared'" class="judgment-note">按共同参与者、对象和地点连线</span>
      <span v-else-if="sharedNames.size" class="judgment-note">{{ sharedNameNote }}</span>
    </div>
    <p v-if="!model.nodes.length" class="empty-state">本篇暂无对应标注。</p>
    <ol v-else-if="showList" class="workspace-graph-stage graph-list" :class="{ 'judgment-list': sources.length }" :aria-label="model.title + '列表'">
      <li v-for="row in rows" :key="row.id">
        <button type="button" :class="{ 'judgment-row': row.badges }" :aria-pressed="row.id === selection" @click="openRow($event, row)">
          <span>{{ row.title || row.label }}</span>
          <span v-if="row.badges" class="judgment-badges">
            <span v-for="badge in row.badges" :key="badge.label" class="judgment-tag" :class="badge.tone">
              {{ badge.label }} <span>{{ badge.count }}</span>
            </span>
          </span>
          <span v-else class="row-type" :class="row.tone || 'blue'">{{ row.title ? row.label + " · " + row.count + " 条" : row.sublabel }}</span>
          <svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
        </button>
      </li>
    </ol>
    <p v-else-if="loadError || rendered.error" class="empty-state">无法加载图谱。<button class="text-action" @click="loadTemplate">重新加载</button></p>
    <div v-else-if="source" class="workspace-graph-stage">
      <Transition name="workspace-graph-fade" mode="out-in">
        <iframe :key="tab" ref="frame" :srcdoc="source" :title="model.title" class="workspace-graph-frame" @load="bindViewer"></iframe>
      </Transition>
    </div>
    <p v-else class="empty-state" role="status">正在加载图谱…</p>
    <section v-if="active?.entries" ref="evidence" class="archify-evidence" :class="{ 'anchored-evidence': detailPosition }" :style="detailPosition" aria-label="标注证据">
      <header tabindex="0" aria-label="移动证据面板，可使用方向键"
        @pointerdown="startDrag" @pointermove="moveDrag" @lostpointercapture="finishDrag" @keydown="moveEvidenceByKey">
        <strong>{{ active.title || active.label }}</strong><button ref="closeButton" type="button" class="archify-evidence-close" aria-label="关闭标注证据" @click.stop="closeEvidence(true)">×</button></header>
      <p v-if="active.sharedName" class="judgment-note">{{ sharedNameNote }}</p>
      <ul>
        <li v-for="(entry, index) in evidenceRows" :key="entry.itemId + '-' + index">
          <span v-if="entry.category" class="judgment-tag">{{entry.category}}</span><strong>{{ entry.title }}</strong>
          <p v-if="entry.source" class="judgment-note">
            <span class="judgment-tag" :class="entry.source.tone">{{ entry.source.name }}</span>
            {{ entry.source.note }}
          </p>
          <p v-if="entry.text&&!entry.facts">{{ entry.text }}</p>
          <ul v-if="entry.facts?.length" class="event-evidence-facts">
            <li v-for="fact in entry.facts" :key="fact.label"><strong>{{ fact.label }}</strong> {{ fact.text }}</li>
          </ul>
          <details v-if="entry.sourceContext" class="assertion-source-context">
            <summary>原文上下文</summary>
            <p>{{ entry.sourceContext.prefix }}<mark>{{ entry.sourceContext.quote }}</mark>{{ entry.sourceContext.suffix }}</p>
            <small>高亮为条目所引原文，其余文字供核对，不代表认定标注正确。</small>
          </details>
          <details v-if="entry.context && entry.context !== entry.text"><summary>原文上下文</summary><p>{{ entry.context }}</p></details>
          <button v-if="entry.itemId" type="button" class="text-action" @click="locate(entry)">定位原文 ↗</button>
        </li>
      </ul>
    </section>
  </dialog>
</template>

<style scoped>
.assertion-source-context p { white-space:pre-wrap; overflow-wrap:anywhere; }
.assertion-source-context mark { color:inherit; background:var(--accent-soft); }

.archify-workspace .panel-toolbar { gap: 8px; padding: 12px 16px; }
.archify-workspace h3 { font-size: 18px; font-weight: 600; }
.archify-workspace .graph-tabs {
  padding: 3px;
  gap: 2px;
  border-radius: 10px;
  background: var(--bg-muted);
  flex-wrap: nowrap;
}
.archify-workspace .graph-tabs .nav-link {
  min-height: 32px;
  padding: 6px 12px;
  font-size: 13px;
  color: var(--text-2);
  border-radius: 8px;
}
.archify-workspace .graph-tabs .nav-link.active {
  color: var(--text);
  background: var(--thumb);
  box-shadow: var(--shadow-xs);
}
.graph-tabs .nav-link.active .badge {
  color: var(--text);
  background: var(--accent-soft);
}
.archify-workspace .graph-expand {
  border: 1px solid var(--line);
  border-radius: 8px;
  color: var(--text-2);
  background: var(--bg);
}
.archify-workspace .graph-expand:is(:hover, :focus-visible, [aria-pressed=true]) {
  background: var(--accent-soft);
  border-color: var(--accent-line);
  color: var(--text);
}
.archify-workspace .workspace-graph-stage { height: clamp(440px, 57vh, 700px); }
.archify-workspace .graph-list { margin: 0; padding: 0 16px; overflow: auto; list-style: none; }
.graph-list button {
  width: 100%;
  padding: 12px;
  min-height: 48px;
  display: grid;
  grid-template-columns: 1fr minmax(0, 40%) 16px;
  align-items: center;
  gap: 12px;
  text-align: start;
  border: 0;
  border-bottom: 1px solid var(--line);
  background: var(--bg);
  color: var(--text);
  font-size: 14px;
  overflow-wrap: anywhere;
}
.graph-list button:is(:hover, :focus-visible, [aria-pressed=true]) { background: var(--accent-soft); }
.graph-list .row-type, .judgment-tag {
  justify-self: end;
  padding: 3px 7px;
  border-radius: 6px;
  font-size: 12px;
  color: color-mix(in srgb, var(--tone) 58%, var(--text));
  background: color-mix(in srgb, var(--tone) 10%, var(--bg));
  --tone: var(--accent);
}
:is(.graph-list, .judgment-sources, .judgment-note) :is(.person,.teal) { --tone: var(--stamp); }
:is(.graph-list, .judgment-sources, .judgment-note) .organization { --tone: var(--purple); }
:is(.graph-list, .judgment-sources, .judgment-note) .amber { --tone: var(--amber-text); }
.graph-list .rose { --tone: var(--red); }
.judgment-sources, .judgment-badges {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.judgment-sources {
  padding: 8px 16px;
  border-bottom: 1px solid var(--line);
}
.judgment-badges { justify-content: end; }
.judgment-tag {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border-radius: var(--radius-pill);
  font-weight: 600;
  line-height: 1.5;
}
.judgment-tag, .judgment-list .row-type { color: color-mix(in srgb, var(--tone) 40%, var(--text)); }
.judgment-tag span { font-variant-numeric: tabular-nums; }
.judgment-note { color: var(--text-2); font-size: 13px; }
.judgment-sources .judgment-note { margin-inline-start: auto; }
.judgment-note .judgment-tag { margin-right: 4px; }
.archify-evidence header strong { overflow-wrap: anywhere; max-height: 4.5em; overflow: auto; }
.archify-evidence.anchored-evidence { box-shadow: var(--float); background: var(--raised); border-radius: 14px; }
@media (max-width: 640px) {
  .archify-workspace .panel-toolbar { padding: 10px 8px; gap: 6px; }
  .archify-workspace h3 { font-size: 16px; }
  .archify-workspace .graph-tabs .nav-link { flex: 1; padding-inline: 2px; }
  .archify-workspace .graph-expand { padding: 8px; }
  .archify-workspace .graph-list { padding-inline: 4px; }
  .judgment-sources { padding-inline: 8px; }
  .judgment-sources .judgment-note { width: 100%; }
  .graph-list button.judgment-row { grid-template-columns: 1fr 16px; gap: 6px; }
  .judgment-row .judgment-badges { grid-area: 2 / 1; justify-content: start; }
  .judgment-row svg { grid-area: 1 / 2 / 3; }
}
@media (max-width: 360px) {
  .judgment-list button { grid-template-columns: 1fr 16px; gap: 6px; }
  .judgment-list .row-type { grid-area: 2 / 1; justify-self: start; }
  .judgment-list svg { grid-area: 1 / 2 / 3; }
}
@media (pointer: coarse) {
  .archify-workspace .graph-tabs .nav-link, .archify-workspace .graph-expand { min-height: 44px; }
}
</style>

<style scoped>
.event-evidence-facts li{display:grid;grid-template-columns:4.5em 1fr;gap:10px;margin:8px 0;align-items:start}
.event-evidence-facts li strong{border-radius:7px;text-align:center;background:#377ce91a;color:var(--accent);padding:3px}
.event-evidence-facts li:nth-child(2n) strong{background:#17ad901c;color:var(--success,#168374)}
.event-evidence-facts li:nth-child(3n) strong{background:#a079eb20;color:#9370d6}
</style>