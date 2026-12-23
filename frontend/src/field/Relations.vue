<script setup>
import {ref} from 'vue'
const editor=ref()
function expand(){
  if(document.fullscreenElement)document.exitFullscreen()
  else editor.value.requestFullscreen()
}
</script>
<template>
  <section ref="editor" class="schema-editor">
    <header><strong>MySQL · 本地副本</strong>
      <details><summary>drawDB · AGPL-3.0</summary>
        <a v-for="file in ['LICENSE','drawdb-source.tar.gz','diagram.jsx','build-diagram.mjs','schema.json']" :key="file" :href="'/diagram/'+file" download>{{file}}</a>
      </details>
      <button class="tool-button" @click="expand">切换全屏</button>
    </header>
    <iframe title="drawDB 数据库设计器" src="/diagram/index.html" allowfullscreen/>
  </section>
</template>
<style scoped>
.schema-editor{background:var(--raised);border:1px solid var(--line);border-radius:16px;overflow:hidden;display:flex;flex-direction:column;height:max(650px,calc(100dvh - 176px))}
.schema-editor:fullscreen{height:100dvh}
header{display:flex;align-items:center;gap:16px;padding:10px 16px;border-bottom:1px solid var(--line);flex-wrap:wrap}
details{margin-left:auto;font-size:12px}a{display:inline-block;margin:4px}iframe{width:100%;flex:1;border:0;background:white}
</style>