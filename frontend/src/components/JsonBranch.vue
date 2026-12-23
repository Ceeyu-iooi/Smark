<script setup>
defineProps(['name','value'])
</script>
<template>
  <details v-if="value!==null && typeof value==='object'">
    <summary>{{name}} <small>{{Array.isArray(value)?'['+value.length+']':'{'+Object.keys(value).length+'}'}}</small></summary>
    <JsonBranch v-for="(v,k) in value" :name="k" :value="v" :key="k"/>
  </details>
  <div v-else>{{name}} <span :class="{string:typeof value==='string'}">{{JSON.stringify(value)}}</span></div>
</template>
<style scoped>
summary{cursor:pointer}
details>*:not(summary){margin-inline-start:16px;border-inline-start:1px solid #e5ebf7;padding-left:8px}
div{overflow-wrap:anywhere}
small{color:#60799b}
span{color:#a34019}
.string{color:#08754f}
</style>
