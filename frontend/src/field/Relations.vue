<script setup>
import {computed,ref,onMounted,nextTick} from 'vue'
import db from './mysql.json'

const surface=ref(null),drawer=ref(true),search=ref(''),mode=ref('表')
const tables=ref(structuredClone(db.tables))
const selected=ref(tables.value.find(t=>t.name==='annotationSnapshot').id)
const zoom=ref(1),left=ref(0),top=ref(0)
const width=258, height=t=>40+t.fields.length*26
const lookup=computed(()=>new Map(tables.value.map(t=>[t.id,t])))
const matches=s=>s.toLowerCase().includes(search.value.trim().toLowerCase())
const results=computed(()=>tables.value.filter(t=>matches(t.name)||t.fields.some(f=>matches(f.name))))
const edges=computed(()=>db.relationships.map(r=>{
  const a=lookup.value.get(r.startTableId), b=lookup.value.get(r.endTableId)
  const i=a.fields.findIndex(f=>f.id===r.startFieldId),j=b.fields.findIndex(f=>f.id===r.endFieldId)
  const x=a.x+(b.x>=a.x?width:0), y=a.y+53+i*26
  const u=b.x+(a.x>=b.x?width:0), v=b.y+53+j*26
  const bend=a.x===b.x?x+36:(x+u)/2
  return {id:r.id,a,b,label:a.fields[i].name+' → '+b.fields[j].name,
    active:[a.id,b.id].includes(selected.value),d:'M'+x+' '+y+' H'+bend+' V'+v+' H'+u}
}))
function layout(){
  const columns=[['workspaceAvatar','workspaceUser','workspaceSession','workspaceNotice'],
    ['assignmentEvent','annotationAssignment','versionAuthor','schemaVersion'],
    ['snapshotKeywordCount','annotationSnapshot','snapshotLabelCount','snapshotMetrics'],
    ['annotationJob','textRevision','textDocument','importBatch']]
  columns.forEach((names,i)=>{
    let y=0
    for(const name of names){
      const t=tables.value.find(t=>t.name===name)
      t.x=i*370;t.y=y;y+=height(t)+60
    }
  })
  fit()
}
function fit(){
  const x=tables.value.map(t=>t.x),y=tables.value.map(t=>t.y)
  const minX=Math.min(...x),minY=Math.min(...y)
  const w=Math.max(...x)+width-minX,h=Math.max(...tables.value.map(t=>t.y+height(t)))-minY
  const area=surface.value
  zoom.value=Math.max(.1,Math.min(1,(area.clientWidth-56)/w,(area.clientHeight-56)/h))
  left.value=(area.clientWidth-w*zoom.value)/2-minX*zoom.value
  top.value=(area.clientHeight-h*zoom.value)/2-minY*zoom.value
}
function focus(t){
  selected.value=t.id
  zoom.value=Math.max(.85,zoom.value)
  left.value=surface.value.clientWidth/2-(t.x+width/2)*zoom.value
  top.value=surface.value.clientHeight/2-(t.y+height(t)/2)*zoom.value
}
function scale(value,e){
  const box=surface.value.getBoundingClientRect()
  const x=e?e.clientX-box.left:box.width/2,y=e?e.clientY-box.top:box.height/2
  const z=Math.max(.1,Math.min(2,value))
  left.value=x-(x-left.value)*z/zoom.value
  top.value=y-(y-top.value)*z/zoom.value
  zoom.value=z
}
let drag
function begin(e,t){
  if(e.button!==0)return
  if(t)selected.value=t.id
  surface.value.setPointerCapture(e.pointerId)
  drag={t,x:e.clientX,y:e.clientY,id:e.pointerId}
}
function move(e){
  if(!drag||drag.id!==e.pointerId)return
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y
  if(drag.t){drag.t.x+=dx/zoom.value;drag.t.y+=dy/zoom.value}
  else{left.value+=dx;top.value+=dy}
  drag.x=e.clientX;drag.y=e.clientY
}
function download(){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify({...db,tables:tables.value},null,2)],{type:'application/json'}))
  a.download='Smark.drawdb.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
onMounted(layout)
</script>
<template>
<div class="schema-board">
  <header><button :aria-expanded="drawer" @click="drawer=!drawer;nextTick(fit)">{{drawer?'收起':'展开'}}目录</button>
    <strong>MySQL 表关系</strong><button @click="download">导出 drawDB</button></header>
  <div class="workspace">
    <aside v-if="drawer">
      <nav><button v-for="k in ['表','关系']" :key="k" :aria-pressed="mode===k" @click="mode=k">{{k}} · {{k==='表'?tables.length:edges.length}}</button></nav>
      <input v-model="search" type="search" placeholder="搜索表或字段" aria-label="搜索表或字段"/>
      <template v-if="mode==='表'">
        <p v-if="!results.length">未找到表或字段</p>
        <div v-for="t in results" :key="t.id">
          <button class="record" :aria-expanded="selected===t.id" @click="focus(t)">{{t.name}}<small>{{t.fields.length}}</small></button>
          <div v-if="selected===t.id" class="fields">
            <div v-for="f in t.fields" :key="f.id">{{f.name}}<small>{{f.primary?'PK ':''}}{{f.type}}{{f.notNull?' · 必填':''}}</small></div>
            <button v-for="r in edges.filter(e=>e.active)" :key="r.id" @click="focus(r.a===t?r.b:r.a)">↗ {{r.a===t?r.b.name:r.a.name}} · {{r.label}}</button>
          </div>
        </div>
      </template>
      <template v-else>
        <button v-for="r in edges.filter(e=>matches(e.a.name+e.b.name+e.label))" :key="r.id" class="relation" @click="focus(r.a)">{{r.a.name}} → {{r.b.name}}<small>{{r.label}}</small></button>
      </template>
    </aside>
    <main ref="surface" @pointerdown="begin($event)" @pointermove="move" @lostpointercapture="drag=null" @pointerup="drag=null" @pointercancel="drag=null" @wheel.prevent="scale(zoom*Math.exp(-$event.deltaY*.001),$event)">
      <div class="plane" :style="{transform:'translate('+left+'px,'+top+'px) scale('+zoom+')'}">
        <svg width="1" height="1" aria-hidden="true"><path v-for="r in edges" :key="r.id" :d="r.d" :class="{linked:r.active}"/></svg>
        <article v-for="t in tables" :key="t.id" :class="{selected:selected===t.id}" :style="{left:t.x+'px',top:t.y+'px',width:width+'px'}" @pointerdown.stop="begin($event,t)">
          <b>{{t.name}}</b><div v-for="f in t.fields" :key="f.id"><span>{{f.primary?'PK ':''}}{{f.name}}</span><small>{{f.type}}</small></div>
        </article>
      </div>
      <footer @pointerdown.stop><button aria-label="缩小" @click="scale(zoom/1.2)">−</button><button @click="scale(1)">{{Math.round(zoom*100)}}%</button><button aria-label="放大" @click="scale(zoom*1.2)">＋</button><button @click="fit">全图</button><button @click="layout">重排</button></footer>
    </main>
  </div>
</div>
</template>
<style scoped>
.schema-board{margin:20px;height:max(530px,calc(100dvh - 138px));display:flex;flex-direction:column;border:1px solid var(--line);border-radius:18px;background:var(--raised);color:var(--text);overflow:hidden}
header,nav,footer,.workspace{display:flex;align-items:center;gap:8px}
header{padding:10px 14px;border-bottom:1px solid var(--line);flex-wrap:wrap}
strong{flex:1}button,input{background:var(--bg-subtle);color:inherit;border:0;border-radius:8px;padding:8px 12px;font-size:13px}
button:hover,[aria-pressed=true],.record[aria-expanded=true]{background:var(--accent-soft);color:var(--accent)}
.workspace{flex:1;align-items:stretch;min-height:0;position:relative;gap:0}
aside{width:min(300px,82%);overflow:auto;padding:12px;background:var(--raised);border-right:1px solid var(--line);z-index:2}
input{width:100%;margin:12px 0}
.record,.relation{width:100%;text-align:left;background:none;padding:12px 8px;border-bottom:1px solid var(--line)}
.record small{float:right}.relation small{display:block}.fields{padding:6px;font-size:12px}.fields button{margin:3px 0;text-align:left;font-size:12px}
main{position:relative;overflow:hidden;flex:1;cursor:grab;touch-action:none;user-select:none;background:radial-gradient(#709ace50 1px,transparent 1px) 0 0/18px 18px,var(--bg-subtle)}
main:active{cursor:grabbing}.plane{transform-origin:0 0;position:absolute}
svg{overflow:visible;pointer-events:none}path{stroke:var(--text-3);opacity:.45;stroke-width:2;fill:none}path.linked{opacity:1;stroke:var(--accent);stroke-width:3}
article,footer{position:absolute;background:var(--raised);box-shadow:0 5px 20px #163f681a;outline:1px solid var(--line);border-radius:10px}
article.selected{outline:3px solid var(--accent);z-index:1}
article b{display:block;border-top:5px solid #22819a;border-radius:10px 10px 0 0;background:var(--bg-muted);padding:7px 12px;height:40px;font-size:15px}
article div,.fields>div{display:flex;align-items:center;justify-content:space-between;height:26px;padding:0 10px;font-size:13px}
small{color:var(--text-3);font:11px monospace}
footer{bottom:14px;right:14px;padding:5px;cursor:auto;gap:2px}
@media(max-width:760px){aside{position:absolute;inset:0 auto 0 0}.schema-board{margin:6px}footer button{padding:8px}}
</style>
