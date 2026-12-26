<script setup>
import {ref,onBeforeUnmount} from 'vue'
const editor=ref()
const frame=ref()
onBeforeUnmount(()=>{
  if(document.fullscreenElement===editor.value) document.exitFullscreen().catch(()=>{})
  if(frame.value) frame.value.src="about:blank"
})
function expand(){
  if(document.fullscreenElement)document.exitFullscreen()
  else editor.value.requestFullscreen()
}
</script>
<template>
  <section ref="editor" class="schema-editor">
      <details><summary>drawDB · AGPL-3.0</summary>
        <a v-for="file in ['LICENSE','drawdb-source.tar.gz','diagram.jsx','build-diagram.mjs','schema.json']" :key="file" :href="'/diagram/'+file" download>{{file}}</a>

      <button class="tool-button" @click="expand">切换全屏</button></details>

    <iframe ref="frame" title="drawDB 数据库设计器" src="/diagram/index.html" allowfullscreen/>
  </section>
</template>
<style scoped>
.schema-editor{position:relative;height:100%;overflow:hidden}
details{position:absolute;z-index:1;right:10px;top:8px;font-size:12px;background:var(--raised);color:var(--text);box-shadow:var(--shadow-card);border-radius:10px;padding:6px 10px}
summary{cursor:pointer}a{display:block;padding:5px}
iframe{width:100%;height:100%;border:0;background:white}
</style>