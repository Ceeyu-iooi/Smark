<script setup>
import { onMounted, onUnmounted, ref, watch } from "vue";
import {computePosition,flip,offset,shift} from "@floating-ui/dom";
const props = defineProps({ anchor: Object, variant: String, minHeight: Number });
const panel = ref(null),
  position = ref({visibility:"hidden"}),
  hidden = ref(false);
let observer;
const close = () => {
  hidden.value = true;
};
const escape = (event) => {
  if (event.key === "Escape") close();
};
watch(
  () => props.anchor,
  () => {
    hidden.value = false;
  },
);
watch([panel,()=>props.anchor],([element,anchor],_,cleanup)=>{
  observer?.disconnect();
  if(!element||!anchor)return;
  const cursor={getBoundingClientRect:()=>new DOMRect(anchor.x,anchor.y,0,0)};
  let version=0;
  async function place(){
    const current=++version;
    const {x,y}=await computePosition(cursor,element,{
      strategy:"fixed",placement:"bottom-start",
      middleware:[offset({mainAxis:18,crossAxis:14}),flip({padding:8,flipAlignment:false}),shift({padding:8,crossAxis:true})]
    });
    if(current===version)position.value={left:x+"px",top:y+"px"};
  }
  cleanup(()=>version++);
  observer=new ResizeObserver(place);
  observer.observe(element);
  place();
},{flush:"post"});
onMounted(() => {
  window.addEventListener("scroll", close, true);
  window.addEventListener("resize", close);
  window.addEventListener("keydown", escape);
});
onUnmounted(() => {
  observer?.disconnect();
  window.removeEventListener("scroll", close, true);
  window.removeEventListener("resize", close);
  window.removeEventListener("keydown", escape);
});
</script>
<template>
  <Teleport to="body"
    ><div
      v-if="anchor && !hidden"
      ref="panel"
      class="pointer-tip"
      role="tooltip"
      :class="variant && `pointer-tip--${variant}`"
      :style="{ ...position, minHeight: minHeight ? `min(${minHeight}px, calc(100dvh - 16px))` : undefined }"
    >
      <slot /></div
  ></Teleport>
</template>
