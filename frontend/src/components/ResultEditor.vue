<script setup>
import {ref, computed, nextTick} from 'vue'
const props = defineProps({rows:Array})
const original = computed(()=>JSON.stringify(props.rows.map(({key,item})=>({layer:key,...item})),null,2))
const draft = ref(null), input = ref(null), mirror = ref(null), message = ref('')
const source = computed(()=>draft.value ?? original.value)
const tokens = /"(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g
// Render only visible lines. Vue escapes all user-provided strings.
const offset = ref(0)
const lines = computed(()=>source.value.split('\n'))
const start = computed(()=>Math.max(0,Math.floor(offset.value/22)-2))
const painted = computed(()=>lines.value.slice(start.value,start.value+32).map(line=>{
  let end=0
  const parts=[]
  for(const m of line.matchAll(tokens)){
    const i=m.index+m[0].length
    parts.push({text:line.slice(end,m.index)}, {text:m[0],type:m[0][0]!=='"'?'literal':/^\s*:/.test(line.slice(i))?'key':'string'})
    end=i
  }
  return [...parts,{text:line.slice(end)}]
}))
function sync(){
  offset.value=input.value.scrollTop
  mirror.value.style.transform='translate('+(-input.value.scrollLeft)+'px,'+(start.value*22-offset.value)+'px)'
}
function parse(){
  message.value=''
  try{
    const data=JSON.parse(source.value)
    if(Array.isArray(data) && data.every(item=>item && typeof item==="object" && !Array.isArray(item)))return data
  }catch{}
  message.value='请检查 JSON，顶层应为对象数组'
}
async function locate(row){
  const entries=parse()
  if(!entries)return
  const index=entries.findIndex(e=>e?.layer===row.key && e.itemId===row.item.itemId)
  if(index<0){message.value='编辑副本里找不到这条标注';return}
  if(draft.value!==null)draft.value=JSON.stringify(entries,null,2)
  await nextTick()
  const line=lines.value.reduce((a,l,i)=>{if(l==='  {')a.push(i);return a},[])[index]
  if(line==null)return
  const el=input.value
  const pos=lines.value.slice(0,line).join('\n').length+1
  el.focus({preventScroll:true})
  el.setSelectionRange(pos,pos)
  el.scrollTop=Math.max(0,line*22-88)
  el.scrollLeft=0
  sync()
  await nextTick()
  mirror.value.children[line-start.value]?.animate([{background:'var(--accent-soft)'},{background:'transparent'}],{duration:1300})
}
function save(){
  const data=parse()
  if(!data)return
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}))
  link.download='annotations.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
defineExpose({locate})
</script>
<template>
<section class="json-panel">
  <header><b>JSON · 全部条目</b><button @click="save">下载副本</button></header>
  <p v-if="message" role="alert">{{message}}</p>
  <div class="code-box">
    <div ref="mirror" aria-hidden="true"><div v-for="(parts,i) in painted" :key="start+i"><small>{{start+i+1}}</small><span v-for="part in parts" :class="part.type">{{part.text}}</span></div></div>
    <textarea ref="input" wrap="off" aria-label="编辑 JSON 副本" spellcheck="false" :value="source" @scroll="sync" @input="draft=$event.target.value;message='';sync()"/>
  </div>
</section>
</template>
<style scoped>
.json-panel{border:1px solid var(--line);border-radius:14px;overflow:hidden;background:var(--bg-subtle);min-width:0;display:flex;flex-direction:column;height:480px}
header{padding:10px 16px;display:flex;justify-content:space-between;border-bottom:1px solid var(--line)}
button{border:0;background:none;color:var(--accent)}
p{color:var(--bs-danger);margin:4px 12px}
.code-box{position:relative;flex:1;overflow:hidden}
.code-box>div,.code-box textarea{position:absolute;inset:0;margin:0;padding:10px 8px 10px 62px;border:0;white-space:pre;tab-size:2;font:13px/22px Consolas,monospace;letter-spacing:0;font-variant-ligatures:none}
.code-box>div>div{height:22px;position:relative}
.code-box textarea{width:100%;height:100%;background:transparent!important;color:transparent!important;caret-color:var(--text);resize:none}
textarea::selection{background:#6095eb42}
small{position:absolute;right:calc(100% + 14px);color:var(--text-3)}
.key{color:var(--accent)}.string{color:#117449}.literal{color:#a85626}
[data-theme=dark] .string{color:#80daa3}[data-theme=dark] .literal{color:#ffc184}
</style>
