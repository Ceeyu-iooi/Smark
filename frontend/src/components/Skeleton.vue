<script setup>
defineProps({layout:{type:String,default:'list'}});
</script>
<template>
  <div role="status" class="loading-shape" :data-layout="layout" aria-label="载入中">
    <div class="sk-line"><i/><i/></div>
    <div v-if="['usage','dashboard','statistics','team'].includes(layout)" class="sk-metrics"><i v-for="n in layout==='usage'?5:3"/></div>
    <div v-if="!['list','jobs','team'].includes(layout)" class="sk-panels"><i/><i v-if="layout!=='chart'"/></div>
    <div v-if="layout!=='chart'" v-for="n in 5" class="sk-row"><i/><i/><i/></div>
  </div>
</template>