<script setup>
import {onMounted,onUnmounted,ref,shallowRef,nextTick} from 'vue'
import {entityNames,taskNames,labelNames,posNames} from '../api.js'
const props=defineProps({editable:Boolean})
const emit=defineEmits(['relabel','add'])
const tip=shallowRef(null), panel=ref()
const labels={ner:Object.keys(entityNames),pos:Object.keys(posNames),
  sentiment:['POSITIVE','NEUTRAL','NEGATIVE'],intent:['INFORM','REQUEST','QUESTION','COMMAND','PROMISE','OTHER'],
  errors:['GRAMMAR','WORD_CHOICE','TYPO','PUNCTUATION']}
const name=key=>entityNames[key]||labelNames[key]||key
const menu=shallowRef(null)
let timer,anchor,pinned=false,inside=false
function create(range,rect){
  if(!props.editable||!labels[range.task])return
  hide()
  show({ ...range, adding:true, matches:[{...range,itemText:range.text,spans:[range]}] },
    {currentTarget:{isConnected:true,getClientRects:()=>[],getBoundingClientRect:()=>rect}},true)
}
const suggestion=ref(''),explanation=ref('')
function choose(item,label){
  if(item.reviewOnly)return
  if(item.task==='errors'&&label)item={...item,suggestion:suggestion.value,explanation:explanation.value}
  if(tip.value.adding)emit('add',item,label)
  else if(item.task==="errors"||label!==item.label)emit('relabel',item,label)
  hide()
}
async function toggle(item){
  pinned=true
  suggestion.value=item.suggestion??''
  explanation.value=item.explanation??''
  menu.value=menu.value===item?null:item
  await nextTick()
  if(panel.value)position(panel.value)
}
function hide(){
  clearTimeout(timer)
  suggestion.value=explanation.value=""
  menu.value=null
  pinned=inside=false
  anchor=null
  tip.value=null
}
function hold(){inside=true;clearTimeout(timer)}
function leave(){
  if(pinned||inside)return
  clearTimeout(timer)
  if(!panel.value?.contains(document.activeElement))timer=setTimeout(hide,240)
}
function show(segment,event,instant=false){
  if(!instant&&(pinned||inside))return
  const el=event.currentTarget
  if(!segment.matches.length)return leave()
  if(!instant&&tip.value&&anchor!==el){leave();return}
  clearTimeout(timer)
  if(anchor===el&&tip.value){if(instant)pinned=true;return}
  hide()
  anchor=el
  pinned=instant
  timer=setTimeout(async()=>{
    if(!el.isConnected)return
    tip.value=segment
    if(segment.adding)menu.value=segment.matches[0]
    await nextTick()
    const box=panel.value
    if(!box||anchor!==el)return
    const rect=Array.from(el.getClientRects()).find(r=>event.clientY>=r.top && event.clientY<=r.bottom) || el.getBoundingClientRect()
    targetRect=rect
    position(box)
  },instant?0:420)
}
let targetRect
function position(box){
    const rect=targetRect
    const center=rect.left+rect.width/2
    const left=Math.max(8,Math.min(innerWidth-box.offsetWidth-8,center-box.offsetWidth/2))
    const above=rect.bottom+box.offsetHeight+18>innerHeight&&rect.top>box.offsetHeight+18
    box.classList.toggle('above',above)
    box.style.left=left+'px'
    box.style.top=Math.max(8,Math.min(innerHeight-box.offsetHeight-8,above?rect.top-box.offsetHeight-12:rect.bottom+15))+'px'
    box.style.setProperty('--arrow',Math.max(14,Math.min(box.offsetWidth-14,center-left))+'px')
}
function dismiss(e){
  if(e.type==='keydown'&&e.key!=='Escape')return
  if(e.target instanceof Node && panel.value?.contains(e.target)&&e.type!=='keydown')return
  hide()
}
const events=['resize','scroll','pointerdown','keydown']
onMounted(()=>events.forEach(type=>window.addEventListener(type,dismiss,true)))
onUnmounted(()=>{hide();events.forEach(type=>window.removeEventListener(type,dismiss,true))})
defineExpose({create,show,hide,leave})
</script>
<template>
<Teleport to="body">
  <section v-if="tip" ref="panel" class="mention-tip" @pointerenter="hold" @pointerleave="inside=false;leave()" @pointerdown="pinned=true" @focusin="pinned=true">
    <article>
      <header><strong>{{tip.matches[0].itemText||tip.text}}</strong><small>[{{tip.matches[0].spans.find(s=>s.start<=tip.start&&s.end>=tip.end)?.start}}, {{tip.matches[0].spans.find(s=>s.start<=tip.start&&s.end>=tip.end)?.end}})</small></header>
      <section v-for="item in tip.matches" :key="item.itemId">
        <div>{{taskNames[item.task]}}<small v-if="item.reviewOnly">候选·待核对</small>
          <button v-if="editable && !item.reviewOnly && labels[item.task]" :aria-expanded="menu===item" :aria-label="'选择'+taskNames[item.task]" :class="'tag-'+item.label" @click="toggle(item)">
            {{name(item.label)||'选择类别'}} <i/>
          </button>
          <b v-else>{{name(item.label)}}</b>
          <button v-if="editable&&!tip.adding&&['ner','errors'].includes(item.task)" class="remove" @click="choose(item,null)">移除</button>
        </div>
        <template v-if="item.task==='errors'&&menu===item">
          <input v-model="suggestion" aria-label="修改建议" placeholder="修改建议，留空表示删除" maxlength="1000">
          <input v-model="explanation" aria-label="说明" placeholder="修改说明" maxlength="1000">
        </template>
        <div v-if="menu===item" class="choices">
          <button v-for="code in labels[item.task]" :key="code" :class="'tag-'+code" :aria-pressed="item.label===code" @click="choose(item,code)">{{name(code)}}</button>
        </div>
      </section>
    </article></section>
</Teleport>
</template>
<style scoped>
.mention-tip{position:fixed;z-index:1080;background:var(--raised);color:var(--text);border:1px solid var(--line);box-shadow:0 13px 40px #20365424,0 0 0 1px #738cff61,0 0 22px #8899ff2e;border-radius:14px;padding:12px 16px;width:max-content;max-width:min(360px,94vw);font-size:13px}
.mention-tip:before{content:'';position:absolute;left:var(--arrow);top:-7px;width:12px;height:12px;background:inherit;border:inherit;border-width:1px 0 0 1px;transform:translateX(-50%) rotate(45deg)}
.mention-tip.above:before{top:auto;bottom:-7px;transform:translateX(-50%) rotate(225deg)}
article{padding:2px;max-height:calc(100dvh - 46px);overflow:auto}
strong{display:block;max-height:4.5em;overflow:auto;overflow-wrap:anywhere;font-size:16px}
div{display:flex;gap:12px;align-items:center;margin-top:8px;flex-wrap:wrap}
button{background:var(--wash,var(--bg-muted));color:var(--tag,var(--text));border:0;border-radius:8px;padding:6px 8px;box-shadow:inset 0 0 0 1px color-mix(in srgb,currentColor 25%,transparent)}
small{margin-left:auto;color:var(--text-2)}

header{display:flex;gap:14px;align-items:baseline}small{white-space:nowrap;font-variant-numeric:tabular-nums}
.choices{display:grid;grid-template-columns:1fr 1fr;gap:5px;max-height:min(245px,44vh);overflow:auto;padding:4px}
button:is(:hover,:focus-visible,[aria-pressed=true]){box-shadow:inset 0 0 0 1px currentColor}
i{display:inline-block;width:7px;height:7px;border:solid currentColor;border-width:0 1px 1px 0;transform:rotate(45deg);margin:0 4px 3px;transition:transform .18s}
[aria-expanded=true] i{transform:rotate(225deg) translate(-2px,-2px)}
input{display:block;width:100%;border:1px solid var(--line);border-radius:6px;padding:5px;margin-top:6px}.remove{color:#d61b42}
</style>
