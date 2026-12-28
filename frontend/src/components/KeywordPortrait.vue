<script setup>
import {computed,ref,watch} from 'vue'
import {keywordSilhouettes,placeKeywords} from '../charts/keywordSilhouette.js'
const props=defineProps({words:{type:Array,default:()=>[]}})
const active=ref(null)
watch(()=>props.words,()=>{active.value=null})
const layout=computed(()=>placeKeywords(props.words));
</script>
<template>
  <p v-if="!words.length" class="muted">暂无保存的关键词</p>
  <figure v-else>
    <svg viewBox="-8 0 496 480" role="group" aria-label="Smark 标识关键词云">
      <path v-for="(shape,i) in keywordSilhouettes" :key="shape" :d="shape" fill-rule="evenodd"
        :fill="i?'var(--cloud-arc)':'var(--cloud-core)'" opacity=".075" aria-hidden="true"/>
      <text v-for="(word,i) in layout" :key="word.itemText" :x="word.x" :y="word.y" :fill="word.zone ? 'var(--cloud-arc)' : 'var(--cloud-core)'"
        :font-size="word.size" text-anchor="middle" dominant-baseline="central" tabindex="0"
        :style="{animationDelay:i*7+'ms'}" @focus="active=word" @pointerenter="active=word" @click="active=word">
        {{word.itemText}}<title>{{word.itemText}} · {{word.count}} 次</title>
      </text>
    </svg>
    <figcaption>{{(active||words[0]).itemText}} · {{(active||words[0]).count}} 次</figcaption>
    <details><summary>频次明细 · 前 {{words.length}} 项</summary>
      <ol><li v-for="word in words" :key="word.itemText">{{word.itemText}} · {{word.count}} 次</li></ol>
    </details>
  </figure>
</template>
<style scoped>
figure{margin:0;text-align:center;--cloud-core:var(--text);--cloud-arc:var(--accent)}
svg{width:min(100%,440px);max-height:460px}
text{font-family:system-ui;font-weight:650;cursor:pointer;transform-box:fill-box;transform-origin:center;transition:transform .15s}

text:hover,text:focus{fill:var(--accent);text-decoration:underline;outline:none}
@media(prefers-reduced-motion:no-preference){
  html:not([data-motion=reduced]) text{animation:sprout .45s backwards}
}
@keyframes sprout{from{opacity:0;transform:scale(.65)}}
figcaption{font-weight:650;overflow-wrap:anywhere}
details{color:var(--text-2);font-size:13px;margin-top:8px}
ol{max-height:180px;overflow:auto;text-align:left;columns:2;overflow-wrap:anywhere}
</style>
