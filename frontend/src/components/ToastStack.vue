<script setup>
import {watch} from "vue";
import {Toaster,toast} from "vue-sonner";
import "vue-sonner/style.css";
const props=defineProps({notice:String, publisherOnly:Boolean});
const emit=defineEmits(["received"]);
watch(()=>props.notice,text=>{
  if(!text)return;
  const notify=/失败|未提交|中断|无法/.test(text)?toast.error:/完成|已|成功/.test(text)?toast.success:toast.info;
  notify(text,{id:text});
  emit("received");
});
</script>
<template>
  <Toaster v-if="!publisherOnly" position="bottom-center" :pause-when-page-is-hidden="true" close-button :duration="4500"
    :visible-toasts="3" :toast-options="{classes:{toast:'workspace-notice'}}" />
</template>
