<script setup>
import HoverCard from "./HoverCard.vue";
const hidden=defineModel("hidden",{default:()=>[]});
import AppIcon from "./AppIcon.vue";
import { computed, ref, watch } from "vue";
import { extractionLayerState } from "../annotationPresentation.js";
import { taskNames, entityNames, labelNames } from "../api.js";
const props = defineProps({
  showReport: Boolean,
  showTokens: Boolean,
  tasks: Array,
  layers: Object,
  side: String,
  activeTask: String,
  jobState: String,
  source: String,
  selectedTasks: Array,
});
const emit = defineEmits(["focus", "activate", "report", "toggle-tokens"]);
const opened = ref(
  props.tasks?.includes(props.activeTask) ? props.activeTask : props.tasks?.[0],
);
function toggleTag(key){
  hidden.value=hidden.value.includes(key)?hidden.value.filter(value=>value!==key):[...hidden.value,key];
}
function toggle(card) {
  const next = opened.value === card.task ? null : card.task;
  if (next) emit("activate", card.task);
  opened.value = next;
}
// POS normally includes tokenization. Independent or partially successful
// tokenization must remain inspectable when there are no POS results.
const tasks = computed(() => props.layers?.segmentation?.status === "success" &&
  props.layers?.pos?.status !== "success" && !props.tasks.includes("segmentation")
  ? ["segmentation", ...props.tasks] : props.tasks);
const groupedTasks = ["ner","pos","sentiment","intent"];
const limit = ref(12);
watch([opened, () => props.layers?.[opened.value]?.result?.resultId], () => { limit.value=12; });
const cards = computed(() =>
  tasks.value.map((task, index) => {
    const layer = props.layers?.[task];
    const { status, description } = extractionLayerState(layer, props.selectedTasks?.includes(task), props.jobState, task);
    return {
      task,
      index,
      items: status === "success" ? layer.result?.items || [] : [],
      status,
      description,
      warning: ["failed","unavailable","noEvidence"].includes(status),
      key: layer?.result?.resultId || status,
    };
  }),
);
// Group by the original code, never by the translated caption. Different
// codes can legitimately have the same translation, especially in drafts.
function clusters(card) {
  const grouped = new Map();
  for (const item of card.items) {
    const key = card.task + ":" + item.label;
    if (!grouped.has(key)) grouped.set(key, {
      key, code: item.label, name: label(item) || "待标注", entries: new Map(), count: 0,
    });
    const group = grouped.get(key);
    const text = previewText(card.task, item);
    if (!group.entries.has(text)) group.entries.set(text, { item, text, count: 0 });
    group.entries.get(text).count += item.spans?.length || 1;
    group.count++;
  }
  return [...grouped.values()].map(group => ({
    ...group,
    count: card.task === "pos" ? group.count : group.entries.size,
    entries: [...group.entries.values()].sort((a,b) => b.count - a.count),
  }));
}
const titles = { left: "词项与证据", right: "标注索引" };
function label(item) {
  return entityNames[item.label] || labelNames[item.label] || item.label || "";
}
function previewText(task, item) {
  if (task === "errors") return item.itemText + " → " + (item.suggestion || "删除");
  if (task === "relations")
    return `${item.subject?.itemText || "主体"} → ${item.object?.itemText || "客体"}`;
  return item.itemText;
}
function choose(card, item = null) {
  emit("focus", { task: card.task, itemId: item?.itemId || null });
}
function caption(task,item,index) {
  if (task === "paragraphs") return "第 " + (index + 1) + " 段";
  if (task === "keywords") return item.spans.length + " 处";
  if (task === "segmentation") return "第 " + (index + 1) + " 词";
  return label(item);
}
</script>
<template>
  <aside
    class="extraction-rail accordion"
    :class="`rail-${side}`"
    :aria-label="titles[side]"
  >
    <header>
      <span class="rail-dot"></span>
      <h2>{{ titles[side] }}</h2>
      <small>{{ source }}</small>
    </header>
    <article
      v-for="card in cards"
      :key="card.task"
      class="extraction-card accordion-item"
      :class="[
        {
          selected: opened === card.task,
          waiting: card.status === 'waiting',
        },
        `extraction-${card.task}`,
      ]"
      :style="{ '--card-delay': `${card.index * 45}ms` }"
    >
      <h3 class="accordion-header">
        <button
          class="extraction-card-heading accordion-button"
          :class="{ collapsed: opened !== card.task }"
          :id="`rail-${side}-${card.task}-heading`"
          :aria-label="taskNames[card.task] + '，' + card.description"
          :aria-expanded="opened === card.task"
          :aria-controls="`rail-${side}-${card.task}`"
          @click="toggle(card)"
        >
          <span class="extraction-kind-mark" :class="card.task"><AppIcon :name="card.task" /></span
          ><strong>{{ taskNames[card.task] }}</strong
          ><span class="extraction-count">{{
            card.status === "success"
              ? card.items.length
              : card.warning
                ? "!"
                : "—"
          }}</span>
        </button>
      </h3>
      <div
        :id="`rail-${side}-${card.task}`"
        class="accordion-collapse collapse"
        :class="{ show: opened === card.task }"
        :inert="opened !== card.task"
        :aria-hidden="opened !== card.task"
        role="region"
        :aria-labelledby="`rail-${side}-${card.task}-heading`"
      >
        <Transition name="extract" mode="out-in"
          ><div :key="card.key" class="extraction-card-content">
            <template v-if="card.status === 'success' && opened === card.task">
              <label v-if="['pos','segmentation'].includes(card.task) && layers?.segmentation?.status === 'success'"
                class="token-toggle">
                <input type="checkbox" :checked="showTokens" @change="emit('toggle-tokens')" />
                显示分词边界 · {{ layers.segmentation.result.items.length }} 词
              </label>
              <p v-if="!card.items.length" class="extraction-empty">
                {{ card.task === "errors" && layers.errors.result?.producerKind === "automatic"
                  ? "已检查，未检出疑似错误。" : "本层暂无标注条目" }}
              </p>
              <div v-else-if="groupedTasks.includes(card.task)" class="extraction-groups">
                <section v-for="(group, i) in clusters(card)" :key="group.key" class="tag-group"
                  :style="{ '--hue': (216 + i * 79) % 360 }" :data-label="group.code">
                  <input :aria-label="'显示' + group.name" type="checkbox"
                    :checked="!hidden.includes(group.key)" @change="toggleTag(group.key)" />
                  <HoverCard :label="group.name + ' · ' + group.count">
                    <template #default="{ close }">
                      <strong>{{ group.name }} · {{ group.count }} 项</strong>
                      <button v-for="entry in group.entries" :key="entry.text" class="extraction-chip"
                        @click="close(); choose(card, entry.item)">
                        <span>{{ entry.text }}</span><small>{{ entry.count }} 处</small>
                      </button>
                    </template>
                  </HoverCard>
                </section>
              </div>
              <div v-else class="evidence-list">
                <div v-for="(item,index) in card.items.slice(0,limit)" :key="item.itemId" class="evidence-row">
                  <button type="button" class="evidence-entry" title="定位到原文"
                    @click="emit('focus',{task:card.task,itemId:item.itemId,locateSource:true})">
                    <small>{{ caption(card.task,item,index) }}</small>
                    <span>{{ previewText(card.task,item) }}</span>
                  </button>
                  <button v-if="['relations','events'].includes(card.task)" type="button"
                    class="text-action" :aria-label="'在图中查看第 ' + (index+1) + ' 条' + taskNames[card.task]"
                    @click="choose(card,item)">看图</button>
                </div>
                <button v-if="card.items.length > limit" type="button" class="extraction-more"
                  @click="limit+=12">加载更多（剩余 {{ card.items.length - limit }} 条）</button>
              </div>
              <button
                v-if="showReport && card.items.length && (groupedTasks.includes(card.task) || ['keywords','errors'].includes(card.task))"
                class="extraction-more"
                @click="emit('report', card.task)"
              >
                查看{{ taskNames[card.task] }}频次
                <AppIcon name="arrow" :size="15" />
              </button></template
            >
            <p v-else-if="card.warning" class="extraction-error">{{ card.description }}</p>
            <div v-else-if="card.status === 'waiting'" class="extraction-waiting">
              <span></span><span></span><small>{{ card.description }}</small>
            </div>
            <p v-else class="extraction-empty">{{ card.description }}</p>
          </div></Transition
        >
      </div>
    </article>
  </aside>
</template>
<style scoped>
.token-toggle,.evidence-row { display:flex; align-items:center; gap:8px; }
.token-toggle { color:var(--muted); font-size:13px; margin-bottom:10px; }
.evidence-list { max-height:min(42vh,360px); overflow:auto; scrollbar-width:thin; }
.evidence-row + .evidence-row { border-top:1px solid var(--line); }
.evidence-row .text-action { flex:none; }
.evidence-row .evidence-entry {
  flex:1; min-width:0; min-height:44px; display:grid; gap:3px; padding:7px;
  text-align:left; color:var(--text); font-size:13px; border:0;
  background:transparent; border-radius:var(--radius-small); white-space:normal;
}
.evidence-entry:is(:hover,:focus-visible) { background:var(--color-primary-soft); }
.evidence-entry small { color:var(--accent); overflow-wrap:anywhere; }
.evidence-entry span {
  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2;
  line-height:1.55; overflow:hidden; overflow-wrap:anywhere;
}
</style>
