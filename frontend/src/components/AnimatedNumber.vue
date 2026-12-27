<script setup>
import { ref, onMounted, onBeforeUnmount } from "vue";
import NumberFlow from "@number-flow/vue";

defineProps({value:Number,format:Object});
const element=ref(), visible=ref(false), animate=ref(false);
let observer, preference;
onMounted(()=>{
  const update=()=>{animate.value=document.documentElement.dataset.motion!=="reduced";};
  update();
  preference=new MutationObserver(update);
  preference.observe(document.documentElement,{attributes:true,attributeFilter:["data-motion"]});
  observer=new IntersectionObserver(entries=>{
    if(entries.some(entry=>entry.isIntersecting)){
      visible.value=true;
      observer.disconnect();
    }
  });
  observer.observe(element.value);
});
onBeforeUnmount(()=>{observer?.disconnect();preference?.disconnect();});
</script>
<template>
  <span ref="element" class="animated-number" :aria-label="(value||0).toLocaleString('zh-CN',format)">
    <NumberFlow aria-hidden="true" locales="zh-CN" :format="format" :animated="animate" :value="visible ? value||0 : 0"/>
  </span>
</template>
