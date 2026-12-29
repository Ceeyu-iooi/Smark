<script setup>
import {computed,ref,watch} from "vue";
import {taskNames,entityNames,posNames} from "../api.js";
import {tagCode,tagText} from "../chatPresentation.js";
import AppIcon from "./AppIcon.vue";

const props=defineProps({layers:Object,tasks:Array,busy:Boolean});
const emit=defineEmits(["apply","edit"]);
const codes={
  ner:Object.keys(entityNames),pos:Object.keys(posNames),semantic:["TOPIC","LIST_ITEM","EXPLANATION","CONCLUSION","OTHER"],
  sentiment:["NEGATIVE","NEUTRAL","POSITIVE"],intent:["INFORM","REQUEST","QUESTION","COMMAND","PROMISE","OTHER"],
  errors:["GRAMMAR","WORD_CHOICE","TYPO","PUNCTUATION"]
};
const tasks=computed(()=>props.tasks.length?props.tasks:Object.keys(taskNames).filter(key=>props.layers[key]?.length));
const task=ref(tasks.value.find(key=>codes[key])||tasks.value[0]||"ner");
const selected=ref({}),limit=ref(12);
watch(task,()=>{selected.value={};limit.value=12});
const items=computed(()=>props.layers[task.value]||[]);
const changes=computed(()=>items.value.filter((item,index)=>selected.value[index]&&selected.value[index]!==item.label).length);
function apply(){
  if(!changes.value||props.busy)return;
  const next=items.value.map((item,index)=>({...item,label:selected.value[index]||item.label}));
  emit("apply",{task:task.value,items:next},ok=>{if(ok)selected.value={};});
}
</script>
<template>
  <section class="manual-review">
    <header><strong>手动核对当前标注</strong>
      <select aria-label="核对图层" v-model="task" v-if="tasks.length>1" :disabled="busy||changes>0">
        <option v-for="key in tasks" :key="key" :value="key">{{taskNames[key]}}</option>
      </select>
    </header>
    <template v-if="items.length&&codes[task]">
      <div class="choices">
        <label v-for="(item,index) in items.slice(0,limit)" :key="index">
          <small>{{index+1}}</small>
          <span>{{task==="pos"?layers.segmentation?.[item.tokenIndex]?.itemText:item.itemText}}</span>
          <span class="chat-tag" :class="'tag-'+(tagCode(item.label)||'other')">{{tagText(item.label)}}</span>
          <AppIcon name="arrow" :size="14"/>
          <select :value="selected[index]||item.label" :disabled="busy" @change="selected[index]=$event.target.value"
            :class="{'chat-tag':true,['tag-'+(selected[index]||item.label)]:true}" :aria-label="'第 '+(index+1)+' 项新标签'">
            <option v-for="code in codes[task]" :key="code" :value="code">{{tagText(code)}}</option>
          </select>
        </label>
        <button v-if="items.length>limit" class="text-action" @click="limit+=50">继续查看 · 共 {{items.length}} 项</button>
      </div>
      <button class="confirm-review" :disabled="busy||!changes" @click="apply">保存修正结果{{changes?' · '+changes+' 项':''}}</button>
      <small>请选择新标签。保存时一并提交当前草稿的其他改动。</small>
    </template>
    <template v-else>
      <p>{{items.length?'请在原文中核对边界与关联项。':'当前图层还没有标注。'}}</p>
      <button class="confirm-review" :disabled="busy" @click="emit('edit',task)">去修改{{taskNames[task]}}</button>
    </template>
  </section>
</template>
<style scoped>
.manual-review{font-size:13px;margin:12px 0}
header,label{display:flex;align-items:center;gap:6px;padding:6px 0;border-bottom:1px solid var(--line)}
header{justify-content:space-between}
label span:first-of-type{flex:1;min-width:0;overflow-wrap:anywhere}
.choices{max-height:216px;overflow:auto;overscroll-behavior:contain}
select{border:1px solid var(--line);border-radius:8px;padding:4px;background:var(--raised);color:var(--text);max-width:35%}
.confirm-review{display:block;width:100%;margin:10px 0 4px;background:#151724;color:white;border:0;border-radius:24px;padding:8px}
.confirm-review:disabled{opacity:.5}
small{color:var(--text-2)}
</style>
