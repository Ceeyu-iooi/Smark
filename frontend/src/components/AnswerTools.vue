<script setup>
import {computed,ref} from "vue";
import {usageSummary} from "../chatActions.js";
import AppIcon from "./AppIcon.vue";
const props=defineProps({line:Object,chat:Array,busy:Boolean});
defineEmits(["retry","copy"]);
const open=ref(false);
const total=computed(()=>usageSummary(props.chat));
function ratio(usage){
  return usage?.input>0 && usage.cached!=null ? (100*usage.cached/usage.input).toFixed(1)+"%" : "—";
}
const display=value=>value==null?"未上报":value.toLocaleString();
</script>
<template>
  <div class="commands">
    <button aria-label="复制回答" title="复制回答" @click="$emit('copy')"><AppIcon name="duplicate" :size="17"/></button>
    <button aria-label="会话用量" title="会话用量" :aria-expanded="open" @click="open=!open"><AppIcon name="chart" :size="17"/></button>
    <button class="retry" aria-label="重新生成" title="以当前标注重新生成" :disabled="busy" @click="$emit('retry')"><AppIcon name="repeatAnswer" :size="17"/></button>
  </div>
  <div class="receipt" v-if="open">
    <strong>Token 用量</strong><b>本次</b><b>话题已知</b>
    <template v-for="(label,key) in {input:'输入',output:'输出',cached:'缓存命中'}" :key="key">
      <span>{{label}}</span><span>{{line.local?'本地':display(line.usage?.[key])}}</span><span>{{total.remote?display(total[key]):"本地"}}</span>
    </template>
    <span>输入缓存率</span><span>{{ratio(line.usage)}}</span><span>{{total.missing?"—":ratio(total)}}</span>
    <small v-if="total.missing">{{total.missing}} 轮用量不完整</small>
  </div>
</template>
<style scoped>
.commands{display:flex;gap:4px;margin-top:6px}
.commands button{width:36px;height:36px;display:grid;place-items:center;color:var(--text-2);border:0;border-radius:10px;background:none}
.commands .retry{margin-left:auto}
.commands button:is(:hover,[aria-expanded=true]){background:var(--accent-soft);color:var(--accent)}
.receipt{padding:12px 15px;border-radius:14px;background:var(--bg-muted);display:grid;grid-template-columns:1fr 1fr 1fr;font-size:12px;gap:6px;font-variant-numeric:tabular-nums}
.receipt small{grid-column:1/-1;color:var(--text-2)}
.receipt>*:not(:nth-child(3n+1)){text-align:right}
</style>
