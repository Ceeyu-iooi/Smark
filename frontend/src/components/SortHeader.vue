<script setup>
defineProps({columns:Array,order:Function});
</script>
<template>
  <th v-for="column in columns" :key="column.id" :aria-sort="order(column)" scope="col">
    <button class="sort-field" @click="column.toggleSorting()">
      {{column.columnDef.header}} <span aria-hidden="true">{{column.getIsSorted()==="asc"?"↑":column.getIsSorted()==="desc"?"↓":"↕"}}</span>
    </button>
  </th>
</template>
