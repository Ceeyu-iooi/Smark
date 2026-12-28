<script setup>
import { ref, onUnmounted, useId } from "vue";
import {anchorPanel} from "../floating.js";
const props=defineProps({label:String,center:Boolean, pressed:Boolean, toggle:Boolean});
const emit=defineEmits(["opened","choose"]);
defineExpose({show,close});
const trigger = ref(), panel = ref(), open = ref(false), id = useId();
const pinned = ref(false);
let timer;
function cancel() { clearTimeout(timer); }
function show(fixed) {
  cancel();
  pinned.value ||= fixed;
  if (!panel.value.matches(":popover-open")) panel.value.showPopover();
  if (open.value) return;
  open.value = true;
  listen();
  emit("opened");
}
let stopPositioning;
function trackPosition() {
  const button = trigger.value, el = panel.value;
  stopPositioning = anchorPanel(button, el, props.center ? "bottom" : "bottom-end", {
    gap: props.center ? 13 : 8,
    onPlaced({x, placement}) {
      el.classList.toggle("above", placement.startsWith("top"));
      const r = button.getBoundingClientRect();
      el.style.setProperty("--tip", Math.max(14, Math.min(el.offsetWidth-14, r.left+r.width/2-x))+"px");
    },
  });
}
function preview(event) {
  if (event.pointerType !== "mouse") return;
  cancel();
  timer = setTimeout(() => show(false),280);
}
function leave() {
  cancel();
  if (!pinned.value) timer = setTimeout(close,180);
}
function close() {
  cancel();
  detach();
  panel.value?.hidePopover();
  pinned.value = open.value = false;
}
function outside(event) {
  if (trigger.value && !trigger.value.contains(event.target) && !panel.value.contains(event.target)) close();
}
function escape(event) { if (event.key === "Escape" && open.value) { close(); trigger.value.focus(); } }

function listen(){
  trackPosition();
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", escape);
}
function detach() {
  stopPositioning?.();
  stopPositioning = undefined;
  cancel();
  document.removeEventListener("pointerdown",outside,true);
  document.removeEventListener("keydown",escape);
}
onUnmounted(detach);
</script>
<template>
  <button ref="trigger" :aria-label="label" class="utility-button" :aria-pressed="toggle ? pressed : undefined" :aria-expanded="open" :aria-controls="id"
    @pointerenter="preview" @pointerleave="leave" @click="toggle ? emit('choose') : pinned ? close() : show(true)" @keydown.down.prevent="show(true)"><slot name="trigger">{{label}}</slot></button>
  <button v-if="toggle" class="touch-details" :aria-label="'查看'+label+'详情'" @click="show(true)">…</button>
  <div :id="id" ref="panel" popover="manual" class="history-flyout" :class="{speech:center}" @pointerenter="cancel" @pointerleave="leave" @focusin="pinned=true">
    <div v-if="open" class="flyout-content"><slot :close="close"/></div>
  </div>
</template>

<style scoped>
.history-flyout{--flyout-room:min(480px,var(--available,80dvh));box-sizing:border-box;max-height:var(--flyout-room)}
.flyout-content{max-height:max(0px,calc(var(--flyout-room) - 42px));overflow:auto;overscroll-behavior:contain}
.touch-details{display:none}
@media(any-pointer:coarse){.touch-details{display:block;background:none;border:0;color:var(--text);min-width:36px;min-height:44px}}
</style>
