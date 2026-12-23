<script setup>
import {onMounted,onUnmounted,ref,shallowRef,nextTick} from 'vue'
import {entityNames,taskNames,labelNames,posNames} from '../api.js'
defineProps({editable:Boolean})
const emit=defineEmits(['relabel'])
const tip=shallowRef(null), panel=ref()
const labels={ner:Object.keys(entityNames),pos:Object.keys(posNames),
  sentiment:['POSITIVE','NEUTRAL','NEGATIVE'],intent:['INFORM','REQUEST','QUESTION','COMMAND','PROMISE','OTHER'],
  errors:['GRAMMAR','WORD_CHOICE','TYPO','PUNCTUATION']}
const name=key=>entityNames[key]||labelNames[key]||key
let timer,anchor
function hide(){
  clearTimeout(timer)
  anchor=null
  tip.value=null
}
function hold(){clearTimeout(timer)}
function leave(){
  clearTimeout(timer)
  if(!panel.value?.contains(document.activeElement))timer=setTimeout(hide,240)
}
function show(segment,event,instant=false){
  const el=event.currentTarget
  if(!segment.matches.length)return leave()
  clearTimeout(timer)
  if(anchor===el&&tip.value)return
  hide()
  anchor=el
  timer=setTimeout(async()=>{
    if(!el.isConnected)return
    tip.value=segment
    await nextTick()
    const box=panel.value
    if(!box||anchor!==el)return
    const rect=Array.from(el.getClientRects()).find(r=>event.clientY>=r.top && event.clientY<=r.bottom) || el.getBoundingClientRect()
    const center=rect.left+rect.width/2
    const left=Math.max(8,Math.min(innerWidth-box.offsetWidth-8,center-box.offsetWidth/2))
    const above=rect.bottom+box.offsetHeight+18>innerHeight&&rect.top>box.offsetHeight+18
    box.classList.toggle('above',above)
    box.style.left=left+'px'
    box.style.top=Math.max(8,Math.min(innerHeight-box.offsetHeight-8,above?rect.top-box.offsetHeight-12:rect.bottom+15))+'px'
    box.style.setProperty('--arrow',Math.max(14,Math.min(box.offsetWidth-14,center-left))+'px')
  },instant?0:420)
}
function dismiss(e){
  if(e.type==='keydown'&&e.key!=='Escape')return
  if(e.target instanceof Node && panel.value?.contains(e.target)&&e.type!=='keydown')return
  hide()
}
const events=['resize','scroll','pointerdown','keydown']
onMounted(()=>events.forEach(type=>window.addEventListener(type,dismiss,true)))
onUnmounted(()=>{hide();events.forEach(type=>window.removeEventListener(type,dismiss,true))})
defineExpose({show,hide,leave})
</script>
<template>
<Teleport to="body">
  <section v-if="tip" ref="panel" class="mention-tip" @pointerenter="hold" @pointerleave="leave" @focusout="leave">
    <article><strong>{{tip.matches[0].itemText||tip.text}}</strong>
    <div v-for="item in tip.matches" :key="item.itemId">
      {{taskNames[item.task]}}
      <select v-if="editable && labels[item.task]" :aria-label="'修改'+taskNames[item.task]" :class="'tag-'+item.label"
        :value="item.label" @change="emit('relabel',item,$event.target.value);hide()">
        <option v-for="code in labels[item.task]" :key="code" :value="code">{{name(code)}}</option>
      </select>
      <b v-else>{{name(item.label)}}</b>
      <small>{{item.spans.filter(s=>s.start<=tip.start&&s.end>=tip.end).map(s=>s.start+'–'+s.end).join('、')}}</small>
    </div>
  </article></section>
</Teleport>
</template>
<style scoped>
.mention-tip{position:fixed;z-index:1080;background:var(--raised);color:var(--text);border:1px solid var(--line);box-shadow:0 10px 32px #20365422;border-radius:14px;padding:12px 16px;width:max-content;max-width:min(360px,94vw);font-size:13px}
.mention-tip:before{content:'';position:absolute;left:var(--arrow);top:-7px;width:12px;height:12px;background:inherit;border:inherit;border-width:1px 0 0 1px;transform:translateX(-50%) rotate(45deg)}
.mention-tip.above:before{top:auto;bottom:-7px;transform:translateX(-50%) rotate(225deg)}
article{max-height:calc(100dvh - 46px);overflow:auto}
strong{display:block;max-height:4.5em;overflow:auto;overflow-wrap:anywhere;font-size:16px}
div{display:flex;gap:12px;align-items:center;margin-top:8px;flex-wrap:wrap}
select{background:var(--wash,var(--bg-muted));color:var(--tag,var(--text));border:0;border-radius:8px;padding:5px}
small{margin-left:auto;color:var(--text-2)}
</style>
