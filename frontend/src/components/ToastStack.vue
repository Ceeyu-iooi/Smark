<script setup>
import {watch} from "vue";
import {Toaster,toast} from "vue-sonner";
import "vue-sonner/style.css";
import {notificationTone} from "../notificationTone.js";
const props=defineProps({notice:String, publisherOnly:Boolean});
const emit=defineEmits(["received"]);
watch(()=>props.notice,text=>{
  if(!text)return;
  const tone=notificationTone(text);
  toast[tone](text,{id:text,closeButtonAriaLabel:"关闭通知"});
  emit("received");
});
</script>
<template>
  <Toaster v-if="!publisherOnly" position="bottom-right" container-aria-label="操作反馈" :pause-when-page-is-hidden="true" close-button :duration="4500"
    :visible-toasts="3" :toast-options="{closeButtonAriaLabel:'关闭通知',classes:{toast:'workspace-notice'}}" />
</template>
