<script setup>
import {computed,ref,useId,nextTick,watch} from "vue";
import {anchorPanel} from "../floating.js";
import AppIcon from "./AppIcon.vue";
import deepseek from "../assets/deepseek.svg";
const props=defineProps({providers:Array});
const selected=defineModel();
const emit=defineEmits(["configure"]);
const current=computed(()=>props.providers.find(row=>row.id===selected.value));
const trigger=ref(),menu=ref(),open=ref(false),id=useId();
watch(open,(value,previous,cleanup)=>{
  if(value&&menu.value)cleanup(anchorPanel(trigger.value,menu.value,"top-start"));
},{flush:"post"});
function hide(){
  open.value=false;
  trigger.value.focus();
}
async function toggle(){
  if(open.value)return hide();
  open.value=true;
  await nextTick();
  menu.value?.querySelector('[aria-checked="true"]')?.focus();
}
function move(step){
  const list=Array.from(menu.value.querySelectorAll("button"));
  list[(list.indexOf(document.activeElement)+step+list.length)%list.length].focus();
}
</script>
<template>
  <div class="chat-model" @keydown.esc="open && ($event.stopPropagation(), hide())" @focusout="!$event.currentTarget.contains($event.relatedTarget)&&(open=false)">
    <button class="pick" type="button" ref="trigger" :aria-controls="id" :aria-expanded="open" aria-haspopup="menu"
      :title="current?.model" @click="toggle" @keydown.up.prevent="toggle">
      <img v-if="/deepseek/i.test(current?.model)" :src="deepseek" alt=""/>
      <AppIcon v-else name="layers" :size="16"/>
      <span>{{current?.model||'选择模型'}}</span><AppIcon name="down" :size="14"/>
    </button>
    <div v-if="open" :id="id" class="options" ref="menu" role="menu" aria-label="选择模型"
      @keydown.up.prevent="move(-1)" @keydown.down.prevent="move(1)" @pointerdown.prevent>
      <strong>选择模型</strong>
      <button type="button" role="menuitemradio" v-for="row in providers" :key="row.id"
        :aria-checked="row.id===selected" @click="selected=row.id;hide()">
        <img v-if="/deepseek/i.test(row.model)" :src="deepseek" alt=""/>
        <AppIcon v-else name="layers" :size="17"/>
        <span>{{row.model}}<small>{{row.name}}{{row.hasApiKey?'':' · 待配置'}}</small></span>
        <AppIcon v-if="row.id===selected" name="check" :size="17"/>
      </button>
      <button type="button" role="menuitem" @click="hide();emit('configure')">模型设置</button>
    </div>
  </div>
</template>
<style scoped>
.chat-model{min-width:0;margin-right:auto}
button{color:inherit;border:0;display:flex;align-items:center;background:none;gap:7px;max-width:100%;padding:7px 10px;font-size:13px;text-align:left;border-radius:10px}
img{width:18px}
svg,img{flex:none}
.pick{border-radius:99px;background:var(--bg-muted);line-height:20px}
.pick span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.pick[aria-expanded=true] svg:last-child{transform:rotate(180deg)}
.options{position:fixed;inset:auto;z-index:3;border-radius:18px;background:var(--raised);border:1px solid var(--line);box-shadow:0 10px 36px #17234320,0 3px 8px #17234309;padding:7px;width:min(304px,calc(100vw - 38px));max-height:min(350px,50dvh,var(--available,50dvh));overflow-y:auto;overscroll-behavior:contain}
.options strong{display:block;padding:6px 10px;font-size:12px;color:var(--text-2)}
.options button{width:100%}
.options button span{flex:1}
.options small{display:block;color:var(--text-2)}
.options button[aria-checked=true]{background:var(--accent-soft);color:var(--accent)}
button:hover{background:var(--bg-hover)}
</style>
