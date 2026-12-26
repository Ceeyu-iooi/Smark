<script setup>
import {computed,ref,watch} from 'vue'
import {request,taskNames,entityNames,posNames,labelNames} from '../api.js'
const props=defineProps({documentId:String,snapshot:Object,draft:Object,job:Object,popup:Boolean})
const opened=ref(!props.popup),json=ref(false),before=ref(null),busy=ref(false),error=ref('')
let timer
function leave(){if(props.popup)timer=setTimeout(()=>opened.value=false,350)}
function enter(){clearTimeout(timer);opened.value=true}
watch(()=>[opened.value,props.documentId,props.snapshot?.id,!!props.draft],async ([open,id,sid,draft],_,cleanup)=>{
  if(!open)return
  let stale=false
  cleanup(()=>stale=true)
  before.value=null
  busy.value=true
  error.value=''
  try{
    if(draft){before.value=props.snapshot;return}
    if(!sid)return
    const {snapshots}=await request('/documents/'+id+'/revisions')
    const list=[...snapshots].sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
    const index=list.findIndex(row=>row.id===sid)
    if(index<0)throw Error('快照已更新，请重新打开对比。')
    const base=list.find(row=>row.id===list[index].baseSnapshotId)||list[index+1]
    if(base){
      const previous=await request('/documents/'+id+'/snapshots/'+base.id)
      if(!stale)before.value=previous
    }
  }catch(e){if(!stale)error.value=e.message}
  finally{if(!stale)busy.value=false}
},{immediate:true})
const title=code=>entityNames[code]||posNames[code]||labelNames[code]||code
const fields={rank:'排名',label:'类别',itemText:'内容',spans:'区间',roles:'角色',suggestion:'建议',explanation:'说明',subject:'主体',object:'客体'}
// IDs and redundant text are regenerated on save. Compare only stable semantic fields.
function normalize(value){
  if(Array.isArray(value))return value.map(normalize)
  if(value && typeof value==='object')return Object.fromEntries(Object.keys(value).sort()
    .filter(k=>!['surfaceText','itemId','tokenItemId','resultId'].includes(k))
    .map(k=>[k,normalize(value[k])]))
  return value
}
function entries(layers){
  const rows=new Map()
  for(const [task,layer] of Object.entries(layers||{})){
    for(const item of layer.result?.items||[]){
      const data=Object.fromEntries(Object.keys(fields).filter(k=>item[k]!=null && !(k==='label'&&!item[k])).map(k=>[k,normalize(item[k])]))
      const key=task+JSON.stringify(data.spans?.map(s=>[s.start,s.end])||data.itemText)
      if(!rows.has(key))rows.set(key,[])
      rows.get(key).push({task,...data})
    }
  }
  return rows
}
const changes=computed(()=>{
  const old=entries(before.value?.layers),current=entries(props.draft||props.snapshot?.layers)
  const result=[]
  for(const key of new Set([...old.keys(),...current.keys()])){
    const left=old.get(key)||[],right=current.get(key)||[]
    for(let i=left.length-1;i>=0;i--){
      const j=right.findIndex(row=>JSON.stringify(row)===JSON.stringify(left[i]))
      if(j>=0){left.splice(i,1);right.splice(j,1)}
    }
    for(let i=0;i<Math.max(left.length,right.length);i++){
      const a=left[i],b=right[i]
      const keys=a&&b?Object.keys(fields).filter(k=>JSON.stringify(a[k])!==JSON.stringify(b[k])):['label']
      result.push({a,b,item:b||a,keys,action:!a?'新增':!b?'删除':'修改'})
    }
  }
  return result
})
function formatTime(value){
  if(!value)return ''
  const date=new Date(value)
  if(Number.isNaN(date.getTime()))return value
  return new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(date)
}
function display(item,key){
  const value=item?.[key]
  if(!item)return '—'
  if(key==='label')return title(value)||item.itemText
  return typeof value==='object'?JSON.stringify(value):value||'—'
}
</script>
<template>
  <div class="comparison" @pointerenter="enter" @pointerleave="leave" @keydown.esc="opened=false" @focusin="enter">
    <button v-if="popup" class="quiet-badge" :aria-expanded="opened" @click="enter">对比</button>
    <section v-if="opened" :class="{floating:popup}">
      <header><strong>{{draft?(job?'智能标注':'待保存更改'):snapshot?.producerKind==='manual'?'人工修改':'智能标注'}} · {{changes.length}} 项</strong>
        <div class="switcher"><button :aria-pressed="!json" @click="json=false">标签</button><button :aria-pressed="json" @click="json=true">JSON</button></div>
        <button v-if="popup" aria-label="关闭对比" @click="opened=false">×</button>
      </header>
      <p v-if="!snapshot&&!draft">尚无可对比的快照</p>
      <p v-else-if="busy">读取上一版…</p>
      <p v-else-if="error">{{error}}</p>
      <template v-else>
        <small>{{before?'相对上一版':'首份快照'}} · {{formatTime(job?.createdAt||snapshot?.createdAt)}} {{job?.provider||''}} {{job||!draft&&snapshot?.jobId?' · 任务 '+(job?.id||snapshot.jobId):''}}</small>
        <p v-if="!changes.length">没有标注变化</p>
        <div v-else class="rows">
          <div v-for="({a,b,item,keys,action},i) in changes" :key="i" class="change">
            <strong>{{action}} · {{taskNames[item.task]}}　{{item.itemText}}</strong>
            <div v-if="json" class="split"><pre>{{a?JSON.stringify(a,null,2):'—'}}</pre><pre>{{b?JSON.stringify(b,null,2):'—'}}</pre></div>
            <div v-else v-for="key in keys" :key="key">{{fields[key]}} <span :class="'tag-'+a?.label">{{display(a,key)}}</span> → <span :class="'tag-'+b?.label">{{display(b,key)}}</span></div>
          </div>
        </div>
      </template>
    </section>
  </div>
</template>
<style scoped>
.comparison{position:relative;font-size:13px;color:var(--text);min-width:0}
.floating{position:absolute;left:0;top:calc(100% + 6px);z-index:60;width:min(620px,67vw);background:var(--raised);padding:16px;border-radius:16px;border:1px solid var(--accent-line);box-shadow:0 16px 50px #29367526}
header,.switcher{display:flex;align-items:center;gap:6px}.switcher{margin-left:auto;background:var(--bg-muted);border-radius:20px;padding:3px}
button{border:0;border-radius:20px;padding:5px 10px;background:transparent;color:inherit}
button[aria-pressed=true]{background:var(--accent);color:white}
.rows{max-height:46vh;overflow:auto;margin-top:8px}.change{padding:10px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
strong{display:block;margin-bottom:6px}.change span{display:inline-block;padding:3px 8px;border-radius:7px;color:var(--tag,var(--text));background:var(--wash,var(--bg-muted))}
.split{display:grid;grid-template-columns:1fr 1fr;gap:6px}.split pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f3405312;padding:8px;color:inherit}.split pre+pre{background:#18a77514}
small{overflow-wrap:anywhere}
.comparison button.quiet-badge{color:#087548;background:#dcf8ed;border:1px solid #9bdebf;border-radius:20px;padding:3px 12px;font-weight:600}
</style>