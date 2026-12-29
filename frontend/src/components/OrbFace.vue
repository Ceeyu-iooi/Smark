<script setup>
import {defineAsyncComponent,ref,onUnmounted,useId} from 'vue'
const BeanFace=defineAsyncComponent(()=>import('./BeanFace.vue'))
const props=defineProps({state:String,paused:Boolean,rate:{type:Number,default:1},static:Boolean})
const gradId='bean-static-'+useId()
const root=document.documentElement
const neo=ref(root.dataset.material==='neo')
const observer=new MutationObserver(()=>neo.value=root.dataset.material==='neo')
observer.observe(root,{attributes:true,attributeFilter:['data-material']})
onUnmounted(()=>observer.disconnect())
</script>
<template>
  <span v-if="neo && props.static" class="bean-static" aria-hidden="true">
    <svg viewBox="0 0 48 48">
      <defs>
        <radialGradient :id="gradId" cx="38%" cy="28%" r="70%">
          <stop offset="0%" stop-color="#fff4a8"/>
          <stop offset="55%" stop-color="#ffd64a"/>
          <stop offset="100%" stop-color="#f2b224"/>
        </radialGradient>
      </defs>
      <circle cx="24" cy="24" r="19" :fill="'url(#'+gradId+')'" stroke="#231a0d" stroke-width="1.6"/>
      <ellipse cx="17.5" cy="21" rx="2.6" ry="3.2" fill="#101909"/>
      <ellipse cx="30.5" cy="21" rx="2.6" ry="3.2" fill="#101909"/>
      <circle cx="16.7" cy="19.8" r=".85" fill="#fff"/>
      <circle cx="29.7" cy="19.8" r=".85" fill="#fff"/>
      <path d="M19.5 28.2q4.5 2.4 9 0" fill="none" stroke="#99621c" stroke-width="2" stroke-linecap="round"/>
    </svg>
  </span>
  <BeanFace v-else-if="neo" :state="state" :paused="paused" :rate="rate"/>
  <template v-else>
        <span class="orb-core" aria-hidden="true"><i/><i/></span>
        <span class="orbit" v-for="n in 3" :key="n" aria-hidden="true">
          <i v-for="k in 9" :key="k" :style="{transform:'rotate('+(40*k+n*9)+'deg) translateY('+(19+n)+'px)',opacity:k/10}"/>
        </span>
      </template>

</template>
<style scoped>
.bean-static{display:grid;place-items:center;width:100%;height:100%;pointer-events:none}
.bean-static svg{width:100%;height:100%;display:block}
</style>
