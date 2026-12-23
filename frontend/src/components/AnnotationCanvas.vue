<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { entityNames, taskNames, labelNames } from "../api.js";
import AnnotationTip from "./AnnotationTip.vue";
import { hitCharacter } from "../selectionRange.js";
import { buildSegments } from "../annotationPresentation.js";
function entityTag(segment) {
  const entity = segment.matches.find(item => item.task === 'ner' && item.spans.some(span => span.end === segment.end));
  return entity ? entityNames[entity.label] || entity.label : undefined;
}
const props = defineProps({
  text: { type: String, default: "" },
  items: { type: Array, default: () => [] },
  selectable: Boolean, editable:Boolean,
  pointMode: Boolean,
  picked: Object,
  focusedItem: String,
  focusRange: Object,
  preferences: Object,
  revealKey: String,
  breaks: { type: Array, default: () => [] },
});
const emit = defineEmits(["relabel","select", "focus", "point"]);
const canvas = ref(null),
  tip = ref(null);
const segments = computed(() => buildSegments(props.text, props.items, props.breaks,
  [props.focusRange, props.picked].filter(Boolean).flatMap(r => [r.start, r.end])));
function selectText() {
  if (!props.selectable) return;
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (
    !canvas.value.contains(range.startContainer) ||
    !canvas.value.contains(range.endContainer)
  )
    return;
  const prefix = range.cloneRange();
  prefix.selectNodeContents(canvas.value);
  prefix.setEnd(range.startContainer, range.startOffset);
  // Reject selections splitting a surrogate pair before computing code point offsets.
  const text = range.toString();
  if (!text.trim() || !text.isWellFormed()) return;
  const start = Array.from(prefix.toString()).length;
  const end = start + Array.from(text).length;
  if (props.picked?.start === start && props.picked?.end === end) return;
  emit("select", { start, end, text });
}
let down = null;
function startGesture(event) {
  if (!props.selectable || event.button !== 0 || !event.isPrimary) return;
  down = { x: event.clientX, y: event.clientY, id: event.pointerId };
  // A rapid second click must not trigger the browser's word selection.
  if (props.pointMode) window.getSelection()?.removeAllRanges();
}
function finishGesture(event) {
  if (!down || event.pointerId !== down.id) return;
  const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
  down = null;
  if (!props.selectable) return;
  if (props.pointMode && moved < 5 && canvas.value.contains(event.target)) {
    const index = hitCharacter(canvas.value, event);
    window.getSelection()?.removeAllRanges();
    if (index != null) emit("point", index);
  } else selectText();
}
function cancelGesture() { down = null; }
function selectionChanged() {
  if (!down && !props.pointMode) selectText();
}
onMounted(() => {
  document.addEventListener("pointerup", finishGesture);
  document.addEventListener("pointercancel", cancelGesture);
  document.addEventListener("selectionchange", selectionChanged);
});
onUnmounted(() => {
  document.removeEventListener("pointerup", finishGesture);
  document.removeEventListener("pointercancel", cancelGesture);
  document.removeEventListener("selectionchange", selectionChanged);
});

</script>
<template>
  <div
    ref="canvas"
    class="annotation-canvas"
    :class="{ 'annotation-reveal': revealKey }"
    :style="{
      fontFamily: preferences?.fontFamily,
      fontSize: `${preferences?.fontSize || 19}px`,
      lineHeight: items.some(i=>i.task==='ner') ? Math.max(2,preferences?.lineHeight || 2.1) : preferences?.lineHeight || 2.1,
    }"
    @pointerdown="startGesture"
    @keyup="selectText"
    @pointerleave="tip?.leave()"
    @wheel="tip?.hide()"
  >
    <span
      v-for="(segment, index) in segments"
      :key="`${revealKey}-${segment.start}`"
      :data-start="segment.start"
      :data-entity="entityTag(segment)"
      :class="[
        segment.classes, entityTag(segment) ? 'tag-'+segment.matches.find(i=>i.task==='ner').label : '',
        {
          'semantic-break': segment.breakBefore,
          'studio-picked': picked && segment.start >= picked.start && segment.end <= picked.end,
          'has-annotation': segment.matches.some(item => item.task !== 'paragraphs'),
          'token-end': segment.tokenEnd,
          'token-start': segment.tokenStart,
          'focused-text': (focusRange && segment.start >= focusRange.start && segment.end <= focusRange.end) || segment.matches.some(
            (item) => item.itemId === focusedItem,
          ),
        },
      ]"
      :style="{
        '--reveal-delay': `${(index / Math.max(1, segments.length)) * Math.min(1600, segments.length * 18)}ms`,
      }"
      :tabindex="
        segment.matches.length && segment.firstCharacter !== false
          ? 0
          : undefined
      "
      :aria-label="
        segment.matches.length
          ? segment.matches
              .map(
                (item) =>
                  `${taskNames[item.task]} ${entityNames[item.label] || labelNames[item.label] || item.label || ''}`,
              )
              .join('；')
          : undefined
      "
      @pointerenter="tip?.show(segment, $event)" @pointerleave="tip?.leave()" @pointerup="!selectable && tip?.show(segment,$event,true)"
      @focus="tip?.show(segment, $event)"
      @blur="tip?.leave()"
      @click="
        !pointMode && segment.matches.length &&
        emit(
          'focus',
          segment.matches.map((item) => item.itemId),
        )
      "
      @keydown.enter="
        emit(
          'focus',
          segment.matches.map((item) => item.itemId),
        )
      "
      >{{ segment.text }}</span
    >
  </div>
  <AnnotationTip ref="tip" :key="revealKey" :editable="editable" @relabel="(item,label)=>emit('relabel',item,label)"/>
</template>
