<script setup>
import {defineAsyncComponent,ref,onUnmounted} from 'vue'
const BeanFace=defineAsyncComponent(()=>import('./BeanFace.vue'))
defineProps({state:String,paused:Boolean,rate:{type:Number,default:1}})
const root=document.documentElement
const neo=ref(root.dataset.material==='neo')
const observer=new MutationObserver(()=>neo.value=root.dataset.material==='neo')
observer.observe(root,{attributes:true,attributeFilter:['data-material']})
onUnmounted(()=>observer.disconnect())
</script>
<template>
  <BeanFace v-if="neo" :state="state" :paused="paused" :rate="rate"/>
  <template v-else>
        <span class="orb-core" aria-hidden="true"><i/><i/></span>
        <span class="orbit" v-for="n in 3" :key="n" aria-hidden="true">
          <i v-for="k in 9" :key="k" :style="{transform:'rotate('+(40*k+n*9)+'deg) translateY('+(19+n)+'px)',opacity:k/10}"/>
        </span>
      </template>

</template>
