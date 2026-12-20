<script setup>
import { ref } from "vue";
import AppIcon from "./AppIcon.vue";
defineProps({ previews: Boolean });
const system = matchMedia("(prefers-color-scheme: dark)");
const mode = ref(
  localStorage.getItem("semanote.themeMode") ||
    localStorage.getItem("semanote.theme") ||
    "light",
);
const dark = ref(document.documentElement.dataset.theme === "dark");
function followSystem() {
  mode.value = "system";
  applySystem();
}
function applySystem() {
  if (mode.value === "system") {
    dark.value = system.matches;
    document.documentElement.dataset.theme = dark.value ? "dark" : "light";
    localStorage.setItem('semanote.theme',document.documentElement.dataset.theme);
    localStorage.setItem("semanote.themeMode", "system");
  }
}

function choose(next, event) {
  mode.value = next ? "dark" : "light";
  localStorage.setItem("semanote.themeMode", mode.value);
  dark.value = document.documentElement.dataset.theme === "dark";
  if (next === dark.value) {
    localStorage.setItem('semanote.theme',next ? 'dark' : 'light');
    return;
  }
  const root = document.documentElement;
  const apply = () => {
    dark.value = next;
    root.dataset.theme = next ? "dark" : "light";
    localStorage.setItem("semanote.theme", root.dataset.theme);
  };
  if (
    !document.startViewTransition ||
    matchMedia("(prefers-reduced-motion: reduce)").matches ||
    root.dataset.motion === "reduced"
  )
    return apply();
  const x = event.clientX || innerWidth / 2,
    y = event.clientY || 0;
  const radius = Math.hypot(
    Math.max(x, innerWidth - x),
    Math.max(y, innerHeight - y),
  );
  const transition = document.startViewTransition(apply);
  transition.ready
    .then(() =>
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${radius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: 420,
          easing: "ease-out",
          pseudoElement: "::view-transition-new(root)",
        },
      ),
    )
    .catch(() => {});
}
</script>
<template>
  <div
    :class="previews ? 'appearance-modes' : 'theme-switch'"
    role="group"
    aria-label="界面主题"
  >
    <button
      type="button"
      :class="previews ? 'appearance-mode' : 'theme-option'"
      :aria-pressed="mode === 'system'"
      aria-label="跟随系统主题"
      @click="followSystem"
    >
      <span v-if="previews" class="mode-preview" data-mode="system"
        ><i></i><span><b></b><b></b><b></b></span
        ><span><b></b><b></b><b></b></span></span
      ><span class="mode-name"
        ><AppIcon name="layers" :size="16" /><span v-if="previews"
          >跟随系统</span
        ></span
      ></button
    ><button
      v-for="item in [
        { dark: false, icon: 'sun', label: '浅色主题' },
        { dark: true, icon: 'moon', label: '深色主题' },
      ]"
      :key="item.icon"
      :class="[
        previews ? 'appearance-mode' : 'theme-option',
        { selected: mode !== 'system' && dark === item.dark },
      ]"
      type="button"
      :aria-label="item.label"
      :aria-pressed="mode !== 'system' && dark === item.dark"
      :title="item.label"
      @click="choose(item.dark, $event)"
    >
      <span
        v-if="previews"
        class="mode-preview"
        :data-mode="item.dark ? 'dark' : 'light'"
        ><i></i><span><b></b><b></b><b></b></span
        ><span><b></b><b></b><b></b></span></span
      ><span class="mode-name"
        ><AppIcon :name="item.icon" :size="16" /><span v-if="previews">{{
          item.dark ? "深色" : "浅色"
        }}</span></span
      >
    </button>
  </div>
</template>
