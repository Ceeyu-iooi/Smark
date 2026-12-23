<script setup>
import {ref,computed,onMounted,onBeforeUnmount,nextTick} from 'vue'
import {EditorView,keymap,lineNumbers,highlightActiveLine} from '@codemirror/view'
import {EditorState} from '@codemirror/state'
import {json} from '@codemirror/lang-json'
import {foldGutter,foldKeymap,syntaxHighlighting,defaultHighlightStyle,unfoldAll} from '@codemirror/language'
import {history,historyKeymap,defaultKeymap} from '@codemirror/commands'
import JsonBranch from './JsonBranch.vue'

const props=defineProps({rows:Array})
const host=ref(), tree=ref(false), message=ref(''), selected=ref(-1)
let view, target
const initial=computed(()=>props.rows.map(({key,item})=>({...item,layer:key})))
const nodes=ref([])
onMounted(()=>{
  view=new EditorView({parent:host.value,state:EditorState.create({
    doc:JSON.stringify(initial.value,null,2),
    extensions:[lineNumbers(),foldGutter(),history(),highlightActiveLine(),json(),
      syntaxHighlighting(defaultHighlightStyle),keymap.of([...historyKeymap,...foldKeymap,...defaultKeymap]),
      EditorView.contentAttributes.of({'aria-label':'JSON 编辑副本'}),
      EditorView.updateListener.of(e=>{if(e.docChanged)message.value=''})]
  })})
})
onBeforeUnmount(()=>view?.destroy())
function parse(){
  try{
    const data=JSON.parse(view.state.doc.toString())
    if(Array.isArray(data)&&data.every(x=>x&&typeof x==='object'&&!Array.isArray(x))){
      message.value=''
      return data
    }
  }catch{}
  message.value='请检查 JSON 格式，顶层应为对象数组'
}
function switchView(value){
  if(value){
    const data=parse()
    if(!data)return
    nodes.value=data
  }
  tree.value=value
  nextTick(()=>{if(!value)view.requestMeasure();if(target)locate(target)})
}
async function locate(row){
  const data=parse()
  if(!data)return
  target=row
  selected.value=-1
  const index=data.findIndex(x=>x.layer===row.key&&x.itemId===row.item.itemId)
  if(index<0){message.value='副本中找不到这条标注';return}
  selected.value=index
  if(tree.value){
    await nextTick()
    const el=host.value.nextElementSibling?.querySelector('[data-index="'+index+'"]')
    if(el){el.open=true;el.parentElement.scrollTop=el.offsetTop-el.parentElement.offsetTop}
    return
  }
  // Scan the original buffer, retaining whitespace, escaped quotes and numeric precision.
  let depth=0,quoted=false,count=-1,pos=0
  const text=view.state.doc.toString()
  for(let i=0;i<text.length;i++){
    const c=text[i]
    if(quoted&&c==='\\'){i++;continue}
    if(c==='"')quoted=!quoted
    if(quoted)continue
    if(c==='{'&&depth===1&&++count===index){pos=i;break}
    if(c==='{'||c==='[')depth++
    if(c==='}'||c===']')depth--
  }
  unfoldAll(view)
  view.dispatch({selection:{anchor:pos},effects:EditorView.scrollIntoView(pos,{y:'center'})})
  view.contentDOM.focus({preventScroll:true})
  requestAnimationFrame(()=>view.dom.querySelector('.cm-content .cm-activeLine')?.animate(
    [{background:'#bfdbfe'},{background:'transparent'}],{duration:1100}))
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
  <header><b>annotations.json</b><div class="json-modes">
    <button v-for="mode in ['Code','Tree']" :key="mode" :aria-pressed="tree===(mode==='Tree')" @click="switchView(mode==='Tree')">{{mode}}</button>
  </div><button @click="save">下载副本</button></header>
  <p v-if="message" role="alert">{{message}}</p>
  <div v-show="!tree" ref="host" class="code-host"></div>
  <div v-if="tree" class="json-tree">
    <JsonBranch v-for="(node,i) in nodes" :key="i" :name="i" :value="node" :data-index="i" :class="{chosen:i===selected}"/>
  </div>
</section>
</template>
<style scoped>
.json-panel{min-width:0;border:1px solid var(--line);border-radius:14px;overflow:hidden;background:#fff;color:#213653}
header,.json-modes{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
header{padding:8px 12px;border-bottom:1px solid #e7ebf2;justify-content:space-between;font-size:13px}
button{background:none;color:#1855bd;padding:6px 9px;border:0}
.json-modes{background:#f2f5fb;padding:2px;border-radius:20px}
.json-modes{position:relative;isolation:isolate;display:grid;grid-template-columns:1fr 1fr}
.json-modes:before{content:'';position:absolute;inset:2px auto 2px 2px;width:calc(50% - 4px);border-radius:18px;background:#265fdc;z-index:-1;transition:transform .18s}
.json-modes:has(button:last-child[aria-pressed=true]):before{transform:translateX(calc(100% + 4px))}
.json-modes button[aria-pressed=true]{color:white}
.json-tree,.code-host :deep(.cm-editor){height:460px;overflow:auto;font:13px/1.75 Consolas,monospace}
.json-tree{position:relative;padding:8px 16px}
.json-tree :deep(.chosen){background:#eef6ff}
.code-host :deep(.cm-scroller){overflow:auto}
.code-host :deep(.cm-gutters){background:white;color:#718096;border-color:#edf1f5}
.code-host :deep(.cm-activeLine){background:#edf5ff}
p{color:#bc233b;padding:8px}
</style>
