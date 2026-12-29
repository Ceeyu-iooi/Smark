<script setup>
import { ref } from "vue";
import AppIcon from "./AppIcon.vue";
import LayerStatus from "./LayerStatus.vue";
defineProps({ job: { type: Object, required: true } });
defineEmits(["open"]);
const expanded = ref(false);
</script>

<template>
  <details class="task-batch" @toggle="expanded = $event.target.open">
    <summary><AppIcon name="jobs"/> {{ job.title }} · {{ job.done }}/{{ job.items.length }}</summary>
    <template v-if="expanded">
      <div v-for="item in job.items" :key="item.id">
        <i class="sheet-icon"/>
        <button class="table-title" @click="$emit('open', item.id)">{{ item.title }}</button>
        <LayerStatus :job="item"/>
      </div>
    </template>
  </details>
</template>
