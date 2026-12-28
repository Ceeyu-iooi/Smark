<script setup>
// Vue adaptation of Papilot agent-picker.tsx and task-model-picker.tsx (MIT).
import {computed, ref, onUnmounted, useId} from "vue";
import AppIcon from "./AppIcon.vue";
import deepseek from "../assets/deepseek.svg";
const props = defineProps({providers: Array});
const provider = defineModel();
const emit = defineEmits(["configure"]);
const id = useId();
const trigger = ref(), menu = ref(), search = ref(), query = ref(""), open = ref(false);
const current = computed(() => props.providers.find(item => item.id === provider.value));
const key = "smark.recent-models";
function readRecent() {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(value) ? value.filter(item => typeof item === "string").slice(0, 3) : [];
  } catch { return []; }
}
const recent = ref(readRecent());
const groups = computed(() => {
  const choices = props.providers.filter(item =>
    [item.name, item.model].join(" ").toLowerCase().includes(query.value.trim().toLowerCase()));
  const last = recent.value.map(value => choices.find(item => item.id === value)).filter(Boolean);
  return [ ...(!query.value && last.length ? [{name:"最近选择", items:last}] : []),
    {name:"供应商与模型", items:choices} ];
});
function choose(item) {
  provider.value = item.id;
  recent.value = [item.id, ...recent.value.filter(value => value !== item.id)].slice(0, 3);
  try { localStorage.setItem(key, JSON.stringify(recent.value)); } catch {}
  menu.value.hidePopover();
  trigger.value.focus();
}
function position() {
  const box = trigger.value.getBoundingClientRect();
  const panel = menu.value;
  panel.style.left = Math.max(8, box.right - panel.offsetWidth) + "px";
  panel.style.top = Math.max(8, Math.min(innerHeight - panel.offsetHeight - 8, box.bottom + 8)) + "px";
}
function toggle(event) {
  open.value = event.newState === "open";
  if (open.value) {
    position();
    search.value.focus();
    window.addEventListener("resize", position);
  } else {
    query.value = "";
    window.removeEventListener("resize", position);
  }
}
function move(event) {
  const nodes = [search.value, ...menu.value.querySelectorAll("button")];
  const step = event.key === "ArrowDown" ? 1 : -1;
  nodes[(nodes.indexOf(document.activeElement) + step + nodes.length) % nodes.length].focus();
}
onUnmounted(() => window.removeEventListener("resize", position));
</script>
<template>
  <div class="agent-picker">
    <button ref="trigger" class="agent-picker-trigger" type="button" :popovertarget="id"
      :aria-expanded="open" :aria-label="'选择模型，当前' + (current?.model || '未配置')">
      <img v-if="/deepseek/i.test(current?.model)" :src="deepseek" alt="" width="20"/>
      <AppIcon v-else name="layers" :size="18"/>
      <small>{{ current?.name }}</small><span>{{ current?.model || '选择模型' }}</span>
      <AppIcon name="down" :size="16"/>
    </button>
    <div :id="id" ref="menu" class="model-menu" popover="auto" @toggle="toggle"
      @keydown.down.prevent="move" @keydown.up.prevent="move" @keydown.stop>
      <input ref="search" v-model="query" class="form-control" type="search" aria-label="搜索模型"
        placeholder="搜索模型" @keydown.enter.prevent="menu.querySelector('button[data-option]')?.click()"/>
      <section v-for="group in groups" :key="group.name">
        <strong>{{ group.name }}</strong>
        <p v-if="!group.items.length">没有匹配的模型</p>
        <button type="button" v-for="item in group.items" :key="item.id" data-option
          :aria-pressed="provider === item.id" @click="choose(item)">
          <img v-if="/deepseek/i.test(item.model)" :src="deepseek" alt="" width="18"/>
          <AppIcon v-else name="layers" :size="18"/>
          <span>{{ item.model }}</span><small>{{ item.name }}</small>
          <AppIcon v-if="item.id === provider" name="check" :size="16"/>
        </button>
      </section>
      <button type="button" @click="menu.hidePopover(); emit('configure')">
        <AppIcon name="settings" :size="16"/>配置模型供应商
      </button>
    </div>
  </div>
</template>
