<script setup>
import { onMounted, onUnmounted, ref } from "vue";
import { materialChoices, normalizeMaterial, setMaterial } from "../material.js";

const current = ref(normalizeMaterial(document.documentElement.dataset.material));
function sync() { current.value = normalizeMaterial(document.documentElement.dataset.material); }
onMounted(() => window.addEventListener("smark:materialchange", sync));
onUnmounted(() => window.removeEventListener("smark:materialchange", sync));
</script>

<template>
  <div class="settings-row material-chooser">
    <span>界面风格 <small>实验性</small></span>
    <div class="appearance-modes" role="group" aria-label="界面风格">
      <label v-for="item in materialChoices" :key="item.value" class="appearance-mode">
        <input type="radio" name="material" :value="item.value" :checked="current === item.value" @change="setMaterial(item.value)"/>
        <span class="mode-preview material-swatch" :data-swatch="item.value" aria-hidden="true">
          <i></i><span><b></b><b></b><b></b></span><span><b></b><b></b><b></b></span>
        </span>
        <span class="mode-name">{{ item.label }}</span>
      </label>
    </div>
  </div>
</template>
