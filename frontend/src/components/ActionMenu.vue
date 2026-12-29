<script setup>
// Vue port of Papilot src/web/action-menu.tsx (MIT): native top-layer popover,
// collision placement, outside dismissal and roving keyboard focus.
import { ref, watch } from "vue";
import AppIcon from "./AppIcon.vue";
defineProps({ label: { type: String, default: "更多操作" }, actions: Array });
const trigger = ref(null),
  menu = ref(null),
  open = ref(false);
const choices = () => [
  ...menu.value.querySelectorAll("[role=menuitem]:not(:disabled)"),
];
function close(restore = false) {
  menu.value?.hidePopover();
  if (restore) trigger.value?.focus();
}
function show(last = false) {
  menu.value.showPopover();
  const rect = trigger.value.getBoundingClientRect(),
    panel = menu.value;
  panel.style.left =
    Math.max(
      8,
      Math.min(
        rect.right - panel.offsetWidth,
        innerWidth - panel.offsetWidth - 8,
      ),
    ) + "px";
  const below = rect.bottom + 6,
    above = rect.top - panel.offsetHeight - 6;
  panel.style.top =
    Math.max(
      8,
      Math.min(
        below + panel.offsetHeight > innerHeight - 8 && above >= 8
          ? above
          : below,
        innerHeight - panel.offsetHeight - 8,
      ),
    ) + "px";
  const items = choices();
  (last ? items.at(-1) : items[0])?.focus();
}
function keys(event) {
  if (event.key === "Tab") {
    close(true);
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    close(true);
    return;
  }
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const items = choices(),
    index = items.indexOf(document.activeElement);
  items[
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
          items.length
  ]?.focus();
}
function dismiss(event) {
  if (event.type === "resize" || event.target?.contains?.(trigger.value))
    close();
}
watch(open, (visible, _, cleanup) => {
  if (!visible) return;
  window.addEventListener("resize", dismiss);
  document.addEventListener("scroll", dismiss, true);
  cleanup(() => {
    window.removeEventListener("resize", dismiss);
    document.removeEventListener("scroll", dismiss, true);
  });
});
</script>
<template>
  <span class="menu-anchor">
    <button
      ref="trigger"
      type="button"
      class="icon-button more-button"
      :aria-label="label"
      aria-haspopup="menu"
      :aria-expanded="open"
      @click.stop="open ? close() : show()"
      @keydown.down.prevent="show()"
      @keydown.up.prevent="show(true)"
    >
      <AppIcon name="more" />
    </button>
    <div
      ref="menu"
      popover="auto"
      role="menu"
      :aria-label="label"
      class="action-menu"
      @toggle="open = $event.newState === 'open'"
      @keydown.stop="keys"
    >
      <button
        v-for="action in actions"
        :key="action.label"
        type="button"
        role="menuitem"
        :disabled="action.disabled"
        :class="{ 'danger-text': action.danger }"
        @click="
          close(true);
          action.select();
        "
      >
        <AppIcon :name="action.icon" /><span>{{ action.label }}</span>
      </button>
    </div>
  </span>
</template>
