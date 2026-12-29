<script setup>
import {computed, nextTick, onBeforeUnmount, onMounted, ref, watch} from 'vue'
import {placeKeywords} from '../charts/keywordSilhouette.js'
const props=defineProps({words:{type:Array,default:()=>[]}})
const portrait=ref(null),entered=ref(false);
const layout=computed(()=>placeKeywords(props.words));
let observer;
function observePortrait(){
  if(!portrait.value||entered.value)return;
  if(typeof IntersectionObserver==='undefined'){entered.value=true;return;}
  observer?.disconnect();
  observer=new IntersectionObserver(entries=>{
    if(entries.some(entry=>entry.isIntersecting)){
      entered.value=true;
      observer?.disconnect();
    }
  },{threshold:.08});
  observer.observe(portrait.value);
}
onMounted(observePortrait);
watch(()=>props.words.length,async()=>{await nextTick();observePortrait()});
onBeforeUnmount(()=>observer?.disconnect());
</script>
<template>
  <p v-if="!layout.length" class="caption muted">暂无保存的关键词</p>
  <figure v-else ref="portrait" :class="{entered}" class="keyword-portrait">
    <svg viewBox="-8 0 496 480" role="group" aria-label="Smark 标识关键词云">
      <text v-for="(word,i) in layout" :key="word.itemText" :x="word.x" :y="word.y"
        :data-tone="word.tone" :font-size="word.size" text-anchor="middle" dominant-baseline="central"
        tabindex="0" role="img" :aria-label="word.itemText+'，'+word.count+' 次'"
        :style="{'--word-order':Math.min(i,35)}">
        {{word.itemText}}<title>{{word.itemText}} · {{word.count}} 次</title>
      </text>
    </svg>
  </figure>
</template>
<style scoped>
.keyword-portrait{margin:0;text-align:center;
  --ink-0:#4755a3;--ink-1:#157a76;--ink-2:#ad6039;--ink-3:#7654a5;
  --ink-4:#2568a0;--ink-5:#b04074;--ink-6:#626e26;--ink-7:#1864b7}
:global(html[data-theme=dark]) .keyword-portrait{
  --ink-0:#abb4ff;--ink-1:#6bd1bf;--ink-2:#ffbf91;--ink-3:#c5a2ff;
  --ink-4:#82b8f5;--ink-5:#f38fcb;--ink-6:#c8d478;--ink-7:#7db8ff}
svg{width:min(100%,455px);max-height:460px;height:auto;overflow:visible}
text{fill:var(--word-ink,var(--text));font-family:system-ui,sans-serif;font-weight:650;
  cursor:default;transform-box:fill-box;transform-origin:center;
  transition:fill .15s}
text[data-tone="0"]{--word-ink:var(--ink-0)}
text[data-tone="1"]{--word-ink:var(--ink-1)}
text[data-tone="2"]{--word-ink:var(--ink-2)}
text[data-tone="3"]{--word-ink:var(--ink-3)}
text[data-tone="4"]{--word-ink:var(--ink-4)}
text[data-tone="5"]{--word-ink:var(--ink-5)}
text[data-tone="6"]{--word-ink:var(--ink-6)}
text[data-tone="7"]{--word-ink:var(--ink-7)}
text:hover,text:focus-visible{fill:var(--text);text-decoration:underline;outline:none;opacity:1!important}
@media(prefers-reduced-motion:no-preference){
  :global(html:not([data-motion=reduced])) .entered text{
    animation:sprout .52s cubic-bezier(.18,.65,.23,1) backwards;
    animation-delay:calc(var(--word-order)*13ms)
  }
}
@keyframes sprout{from{opacity:0;transform:translateY(4px) scale(.93)}}
</style>
