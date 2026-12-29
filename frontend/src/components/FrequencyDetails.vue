<script setup>
import { computed, ref, watch, onMounted, onUnmounted } from "vue";
import { entityNames, labelNames } from "../api.js";
import { frequencyGroups } from "../annotationPresentation.js";
import LingxiChart from "./charts/LingxiChart.vue";
import PointerTip from "./PointerTip.vue";
import { placeWords } from "../wordCloud.js";
const props = defineProps({
  rows: Array,
  task: String,
  focusedIds: Array,
  tokens: Array,
});
const emit = defineEmits(["focus"]);
const selectedKey = ref(null), tip = ref(null),
  grouping = ref("term");
const cloud = ref(null), cloudWidth = ref(620);
let resizeObserver, measureContext;
onMounted(() => {
  measureContext = document.createElement("canvas").getContext("2d");
  resizeObserver = new ResizeObserver(([entry]) => {
    cloudWidth.value = Math.max(80, entry.contentRect.width);
  });
  if (cloud.value) resizeObserver.observe(cloud.value);
});
watch(cloud, (element, previous) => {
  if (previous) resizeObserver?.unobserve(previous);
  if (element) resizeObserver?.observe(element);
}, { flush: "post" });
onUnmounted(() => resizeObserver?.disconnect());
watch(
  () => props.task,
  (task) => {
    selectedKey.value = null;
    grouping.value = task === "keywords" ? "term" : "label";
  },
  { immediate: true },
);
// A new source or rail selection takes precedence over an earlier chart choice.
watch(() => props.focusedIds, () => { selectedKey.value = null; });
const groups = computed(() => {
  const rows = frequencyGroups(
    (props.rows || []).map((row) => row.item),
    grouping.value,
  );
  return rows.sort((a, b) =>
    b.count - a.count ||
        (a.items[0].spans[0]?.start || 0) - (b.items[0].spans[0]?.start || 0),
  );
});
const maximum = computed(() =>
  Math.max(1, ...groups.value.map((row) => row.count)),
);
// Secondary words are drawn from this snapshot only. They are never counted as keywords.
const contextWords=computed(()=>{
  if(props.task!=="keywords" || cloudWidth.value<500)return [];
  const seen=new Set(groups.value.map(row=>row.text)), counts=new Map();
  for(const {itemText:text} of props.tokens||[]){
    if(!seen.has(text) && /^[一-龥]{2,5}$/u.test(text)) counts.set(text,(counts.get(text)||0)+1);
  }
  return Array.from(counts).sort((a,b)=>b[1]-a[1]).slice(0,12);
});
const cloudLayout = computed(() => placeWords(
  grouping.value === "term" ? groups.value.map(row => ({
    row, size: 13 + Math.min(42, cloudWidth.value / 16) * Math.pow(row.count / maximum.value, .78),
  })) : [],
  cloudWidth.value*(contextWords.value.length ? .62 : 1),
  ({ row, size }) => {
    if (!measureContext) return Array.from(row.text).length * size;
    measureContext.font = `650 ${size}px system-ui`;
    return measureContext.measureText(row.text).width;
  },
));
const selected = computed(
  () =>
    props.task === 'keywords' ? null : groups.value.find((row) => row.key === selectedKey.value) ||
    groups.value.find((row) =>
      row.items.some((item) => props.focusedIds?.includes(item.itemId)),
    ) || (props.task !== 'keywords' ? groups.value[0] : null),
);
function showTip(row, event) { const rect = event.currentTarget.getBoundingClientRect(); tip.value = { x: event.clientX || rect.left, y: event.clientY || rect.bottom, row }; }
const name = (row) =>
  grouping.value === "label"
    ? entityNames[row.text] || labelNames[row.text] || row.text
    : row.text;

// Keep translated captions presentational: distinct source labels can share a caption.
const donutGroups = computed(() => groups.value.map(row => ({
  identity: row.key, model: name(row), total: row.count,
})));
const legendColors = computed(() => new Map(
  window.usageCharts.models(donutGroups.value).map(row => [row.identity, row.color]),
));
</script>
<template>
  <section class="frequency-details" :class="{ 'has-selection': selected }" aria-label="标注频次图">
    <div v-if="task !== 'keywords'" class="frequency-chart-column">
      <div class="frequency-caption"><span>{{ grouping === "label" ? "类别分布" : "词项频次" }}</span></div>
      <div v-if="grouping === 'label' && groups.length" class="frequency-donut-layout">
        <LingxiChart type="donut" title="类别分布" :groups="donutGroups"/>
        <div class="frequency-donut-legend"><button v-for="row in groups" :key="row.key" :class="{ selected: selected?.key === row.key }" :aria-pressed="selected?.key === row.key" @click="selectedKey = row.key"><i :style="{ background: legendColors.get(row.key) }"></i><span>{{ name(row) }}</span><strong>{{ row.count }}</strong></button></div>
      </div>
    </div>
    <div v-else-if="task === 'keywords' && groups.length" ref="cloud" class="frequency-rows word-cloud" :style="{ height: cloudLayout.height + 'px' }">
      <span v-for="([term],i) in contextWords" aria-hidden="true" class="context-term"
        :style="{left:(i%2 ? 89 : 11)+(i%3-1)*3+'%',top:8+Math.floor(i/2)*16+'%'}">{{term}}</span>
      <button
        v-for="({ row, x, y, w, h, size }) in cloudLayout.words"
        :key="row.key"
        class="frequency-row"
        :aria-label="`${name(row)}，${row.count} 次`"
        :style="{ '--cloud-ink': row.count / maximum < .22 ? 'var(--text-2,#748499)' : row.count===maximum ? '#2663cf' : '#398b90', left: `calc(50% + ${x}px)`, top: `calc(50% + ${y}px)`, width: w + 'px', height: h + 'px', '--word-size': size + 'px' }"
        @pointermove="showTip(row, $event)" @pointerleave="tip = null" @focus="showTip(row, $event)" @blur="tip = null"
        @click="showTip(row, $event)"
      >
        <span class="frequency-name"><strong>{{ name(row) }}</strong></span>
      </button>
    </div>
    <section v-if="selected" class="frequency-evidence">
      <header>
        <strong>{{ name(selected) }}</strong
        ><span class="badge evidence-count-badge"
          >{{ selected.count }} 次 · 原文证据</span
        >
      </header>
      <p class="caption muted">
        原文位置 · Unicode 码点
      </p>
      <div class="frequency-occurrences">
        <article
          v-for="{ item, span } in [...selected.positions.values()].sort(
            (a, b) => a.span.start - b.span.start,
          )"
          :key="`${item.itemId}-${span.start}`"
        >
          <button
            class="evidence-occurrence"
            @click="emit('focus', { ...item, focusStart: span.start })"
          >
            <span>{{ item.itemText }}</span
            ><small>[{{ span.start }}, {{ span.end }}) <span aria-hidden="true">↗</span></small>
          </button>
          <p v-if="item.suggestion !== undefined" class="correction-detail">
            建议：{{ item.suggestion || "删除"
            }}<small>{{ item.explanation }}</small>
          </p>
        </article>
      </div>
    </section>
    <p v-else-if="task !== 'keywords' && groups.length" class="caption muted frequency-guide">
      选择词项查看原文证据。
    </p>
    <PointerTip :anchor="tip" variant="compact"><strong>{{ tip?.row?.text }}</strong><p>{{ tip?.row?.count }} 次</p></PointerTip>
  </section>
</template>

<style scoped>
.frequency-chart-column { display:grid; grid-template-rows:auto minmax(0,1fr); }
.frequency-details .frequency-evidence {
  margin:8px 10px 14px;
  background:var(--raised);
  color:var(--text);
  border:1px solid var(--line);
  border-radius:16px;
  box-shadow:var(--shadow-xs);
  transition:border-color .2s ease, box-shadow .2s ease;
}
.frequency-details .frequency-evidence:is(:hover,:focus-within) {
  border-color:var(--accent-line);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 12%,transparent),var(--shadow-sm);
}
.frequency-evidence .evidence-count-badge {
  background:var(--bg-muted);
  color:var(--text-2);
  border:1px solid var(--line);
  font-weight:500;
}
.frequency-evidence .evidence-occurrence { color:var(--text); }
.frequency-evidence .evidence-occurrence small { color:var(--accent); }
.frequency-evidence .caption { color:var(--text-2); }
.frequency-evidence .evidence-occurrence:hover { background:var(--accent-soft); }
@media (prefers-reduced-motion:reduce) { .frequency-details .frequency-evidence {transition:none} }
.frequency-donut-legend button { gap: .5rem; min-width: 0; }
.frequency-donut-legend button > span { min-width: 0; overflow-wrap:anywhere; text-align:start; }
.frequency-donut-legend button strong, .evidence-occurrence small { font-variant-numeric:tabular-nums; }
.frequency-donut-legend button[aria-pressed=true] { box-shadow:inset 2px 0 var(--accent); }
.evidence-occurrence { gap:12px; }
.evidence-occurrence > span { min-width:0; overflow-wrap:anywhere; }
.evidence-occurrence small { flex:none; }
.frequency-details :is(.frequency-donut-legend button,.evidence-occurrence):focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
</style>
