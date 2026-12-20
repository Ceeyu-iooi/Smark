<script setup>
import { onUnmounted, shallowRef } from "vue";
import { entityNames, taskNames, labelNames } from "../api.js";
import PointerTip from "./PointerTip.vue";
defineProps({ tipHeight: Number });

// Pointer motion only updates this small subtree, never the text spans behind it.
const tip = shallowRef(null);
let next, frame;
function show(segment, event) {
  if (!segment.matches.length) return hide();
  const rect = event.clientX == null ? event.currentTarget.getBoundingClientRect() : null;
  next = { ...segment, text: segment.sourceText || segment.text,
    x: event.clientX ?? rect.left, y: event.clientY ?? rect.bottom };
  frame ??= requestAnimationFrame(() => {
    frame = null;
    tip.value = next;
  });
}
function hide() {
  if (frame != null) cancelAnimationFrame(frame);
  frame = next = tip.value = null;
}
onUnmounted(hide);
defineExpose({ show, hide });
</script>
<template>
  <PointerTip :anchor="tip" variant="annotation" :min-height="tipHeight"
    ><strong>{{ tip?.text }}</strong>
    <div v-for="item in tip?.matches" :key="item.itemId" class="popover-row">
      <span><i :class="`tip-dot tip-dot--${item.task}`" aria-hidden="true"></i>{{ taskNames[item.task] }}</span
      ><b>{{
        entityNames[item.label] ||
        labelNames[item.label] ||
        item.label ||
        (item.rank ? `第 ${item.rank} 位` : "词项")
      }}</b><small>{{ (item.spans || []).filter(span => span.start <= tip.start && span.end >= tip.end).map(span => `${span.start}–${span.end}`).join('、') }}</small>
    </div>
    </PointerTip
  >
</template>
