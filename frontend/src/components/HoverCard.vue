<script setup>
import { ref, onUnmounted, useId } from "vue";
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
  if (!open.value) { listen(); emit("opened"); }
  open.value = true;
  place();
}
function place() {
  if (!open.value) return;
  const r = trigger.value.getBoundingClientRect(), el = panel.value;
  const below = innerHeight-r.bottom-20;
  const above = below < 260 && r.top > below;
  el.classList.toggle("above",above);
  el.style.maxHeight = Math.min(480,above ? r.top-20 : below)+"px";
  el.style.setProperty("--flyout-room", el.style.maxHeight);
  el.style.left = Math.max(8,Math.min(innerWidth-el.offsetWidth-8,props.center ? r.left+(r.width-el.offsetWidth)/2 : r.right-el.offsetWidth))+"px";
  el.style.setProperty("--tip",r.left+r.width/2-parseFloat(el.style.left)+"px");
  el.style.top = (above ? r.top-el.offsetHeight-8 : r.bottom+14)+"px";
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
const resize = new ResizeObserver(place);
function listen(){
  resize.observe(panel.value);
document.addEventListener("pointerdown",outside,true);
document.addEventListener("keydown",escape);
window.addEventListener("resize",place);
window.addEventListener("scroll",place,true);
}
function detach() {
  resize.disconnect();
  cancel();
  document.removeEventListener("pointerdown",outside,true);
  document.removeEventListener("keydown",escape);
  window.removeEventListener("resize",place);
  window.removeEventListener("scroll",place,true);
}
onUnmounted(detach);
</script>
<template>
  <button ref="trigger" :aria-label="label" class="utility-button" :aria-pressed="toggle ? pressed : undefined" :aria-expanded="open" :aria-controls="id"
    @pointerenter="preview" @pointerleave="leave" @click="toggle ? emit('choose') : pinned ? close() : show(true)" @keydown.down.prevent="show(true)"><slot name="trigger">{{label}}</slot></button>
  <button v-if="toggle" class="touch-details" :aria-label="'查看'+label+'详情'" @click="show(true)">…</button>
  <div :id="id" ref="panel" popover="manual" class="history-flyout" :class="{speech:center}" @pointerenter="cancel" @pointerleave="leave" @focusin="pinned=true">
    <slot v-if="open" :close="close"/>
  </div>
</template>

<style scoped>
.touch-details{display:none}
@media(any-pointer:coarse){.touch-details{display:block;background:none;border:0;color:var(--text);min-width:36px;min-height:44px}}
</style>
