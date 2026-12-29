<script setup>
import { ref } from "vue";
import { vAttachedMenu } from "../attachedMenu.js";
import AppIcon from "./AppIcon.vue";

const props = defineProps({
  busy: Boolean,
  disabled: Boolean,
  editing: Boolean,
  exportBase: String,
});
const emit = defineEmits(["save", "discard", "notice"]);
const more = ref(null), menu = ref(null), exportButton = ref(null), formats = ref(null);
const expanded = ref(false), exporting = ref(false);
const choices = panel => [...panel.querySelectorAll(":scope > [role=menuitem]:not(:disabled)")];

function show(panel, last = false) {
  if (!panel.matches(":popover-open")) panel.showPopover();
  choices(panel).at(last ? -1 : 0)?.focus({ preventScroll: true });
}
function close(panel) {
  panel.hidePopover();
  (panel === menu.value ? more : exportButton).value.focus({ preventScroll: true });
}
function toggle(panel) {
  if (panel.matches(":popover-open")) close(panel);
  else show(panel);
}
function selectFormat() {
  if (props.exportBase) close(menu.value);
  else emit("notice", "请先保存标注，再导出。");
}
function keys(event) {
  const panel = event.currentTarget;
  if (event.key === " " && event.target.matches("a")) {
    event.preventDefault();
    event.target.click();
    return;
  }
  if (event.key === "Tab") {
    close(menu.value);
    return;
  }
  if (event.key === "Escape" || (panel === formats.value && event.key === "ArrowLeft")) {
    event.preventDefault();
    close(panel);
    return;
  }
  if (event.key === "ArrowRight" && event.target === exportButton.value) {
    event.preventDefault();
    if (!exporting.value) exportButton.value.click();
    return;
  }
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const items = choices(panel);
  const step = event.key === "ArrowUp" ? -1 : 1;
  const index = (items.indexOf(event.target) + step + items.length) % items.length;
  items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : index]?.focus();
}
</script>

<template>
  <div class="save-split">
    <button type="button" class="btn btn-primary save-primary" :aria-busy="busy" :disabled="busy || disabled"
      @click="emit('save')">保存</button>
    <button ref="more" type="button" class="save-more" aria-label="更多操作"
      popovertarget="save-options" aria-haspopup="menu" :aria-expanded="expanded"
      @click.prevent="toggle(menu)" @keydown.down.prevent="show(menu)" @keydown.up.prevent="show(menu, true)">
      <AppIcon name="down" :size="15" />
    </button>
    <div id="save-options" ref="menu" v-attached-menu popover="auto" role="menu" aria-label="保存选项"
      @beforetoggle="expanded = $event.newState === 'open'" @keydown.stop="keys">
      <button ref="exportButton" type="button" role="menuitem" tabindex="-1"
        popovertarget="save-formats" aria-haspopup="menu" :aria-expanded="exporting"
        @click.prevent="toggle(formats)">
        <AppIcon name="import" class="export-icon" :size="16" />导出为
        <AppIcon name="down" class="submenu-arrow" :size="15" />
      </button>
      <div id="save-formats" ref="formats" popover="auto" role="menu" aria-label="导出已保存版本"
        @beforetoggle="exporting = $event.newState === 'open'" @keydown.stop="keys">
        <component v-for="(name, format) in { md: 'Markdown', json: 'JSON', txt: 'TXT' }" :key="format"
          :is="exportBase ? 'a' : 'button'" role="menuitem" tabindex="-1" :aria-disabled="!exportBase"
          :href="exportBase ? exportBase + '?format=' + format : null" :download="exportBase ? '' : null"
          :type="exportBase ? null : 'button'" @click="selectFormat">{{ name }}</component>
      </div>
      <button type="button" role="menuitem" tabindex="-1" :disabled="busy" class="danger-text"
        @click="close(menu); emit('discard')">
        <AppIcon name="trash" :size="16" />放弃修改
      </button>

    </div>
  </div>
</template>
