<script setup>
import {computed,ref} from 'vue'
import db from './mysql.json'
import './field.css'
const search=ref(''), active=ref(db.tables.find(t=>t.name==='annotationSnapshot')),zoom=ref(100)
const tables=computed(()=>db.tables.filter(t=>[t.name,...t.fields.map(f=>f.name)].some(s=>s.toLowerCase().includes(search.value.trim().toLowerCase()))))
const table=id=>db.tables.find(t=>t.id===id)
const edges=computed(()=>db.relationships.filter(r=>[r.startTableId,r.endTableId].includes(active.value.id)).map(r=>{
  const from=table(r.startTableId),to=table(r.endTableId)
  const incoming=to.id===active.value.id
  return {id:r.id,incoming,other:incoming?from:to,left:from.fields.find(f=>f.id===r.startFieldId).name,right:to.fields.find(f=>f.id===r.endFieldId).name}
}))
function download(){
  const url=URL.createObjectURL(new Blob([JSON.stringify(db,null,2)],{type:'application/json'}))
  const a=document.createElement('a')
  a.href=url;a.download='Smark.drawdb.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
</script>
<template>
<div class="field-studio">
<header><div><h1>MySQL 表关系</h1>
<p>drawDB · {{db.tables.length}} 张表　{{db.tables.reduce((n,t)=>n+t.fields.length,0)}} 个字段　{{db.relationships.length}} 条外键</p></div>
<button class="download" @click="download">下载 drawDB JSON</button></header>
<div class="schema">
<section><input type="search" v-model="search" placeholder="搜索表或字段" aria-label="搜索表或字段">
<div class="directory"><button v-for="t in tables" :key="t.id" :aria-pressed="active.id===t.id" @click="active=t">{{t.name}}</button></div>
<p v-if="!tables.length">没有匹配的表或字段</p></section>
<section><header><h2>{{active.name}}</h2><label>缩放 <input type="range" min="75" max="140" v-model.number="zoom"> {{zoom}}%</label></header>
<p>箭头从外键指向被引用的字段。点击关联表可继续追踪。</p>
<div class="paper">
<div class="diagram" :style="{zoom:zoom/100}">
<div class="record"><b>{{active.name}}</b>
<div v-for="f in active.fields" :key="f.id"><span>{{f.name}} <small v-if="f.primary">主键</small></span><code>{{f.type}}{{f.size?'('+f.size+')':''}}</code></div></div>
<div class="links">
<button v-for="e in edges" :key="e.id" @click="active=e.other" :class="{incoming:e.incoming}">
<b>{{e.other.name}}</b>
<span>{{e.incoming?e.right:e.left}} {{e.incoming?'←':'→'}} {{e.incoming?e.left:e.right}}</span>
</button>
<p v-if="!edges.length">建表语句未声明关联外键</p>
</div>
</div>
</div>
<details><summary>索引与约束</summary>
<p v-for="idx in active.indices" :key="idx.name">{{idx.name}} · {{idx.unique?'唯一索引':'索引'}} · {{idx.fields.join(', ')}}</p>
<dl><div v-for="f in active.fields" :key="f.id"><dt>{{f.name}}</dt><dd>{{f.primary?'主键':f.notNull?'非空':'可空'}} {{f.unique?'唯一':''}}</dd></div></dl>
</details>
<p>来源为项目建表语句。下载后可在 <a href="https://www.drawdb.app/editor" target="_blank" rel="noopener noreferrer">drawDB</a> 的 MySQL 画布中导入 JSON。</p>
</section>
</div>
</div>
</template>
<style scoped>
.schema{display:grid;grid-template-columns:244px minmax(0,1fr);gap:16px}
.schema section{padding:16px}
.directory{display:grid;gap:2px}
.directory button{text-align:left;border:0;background:transparent}
.directory button[aria-pressed=true]{background:var(--color-primary-soft);color:var(--color-primary);font-weight:600}
input[type=search]{width:100%;margin-bottom:12px}
.paper{overflow:auto;background:radial-gradient(var(--color-border) 1px,transparent 1px) 0 0/16px 16px;border-radius:12px;background-color:var(--color-page)}
.diagram{display:grid;grid-template-columns:1.2fr 1fr;gap:52px;min-width:620px;align-items:center;padding:28px}
.record,.links button{border:1px solid var(--color-border);border-radius:12px;background:var(--color-canvas);box-shadow:0 6px 18px #132d4710}
.record b{display:block;padding:16px;background:#106d68;color:white;border-radius:12px 12px 0 0}
.record div{padding:10px 12px;display:flex;justify-content:space-between;gap:6px;font-size:13px;border-top:1px solid var(--color-border)}
small,code{color:var(--color-secondary)}
.links{display:grid;gap:12px}
.links button{position:relative;text-align:left;padding:12px;display:grid;gap:4px;border-left:4px solid #297a77}
.links button.incoming{border-left-color:#537bc0}
.links button:before{content:"";position:absolute;left:-32px;top:50%;width:28px;border-top:1px solid var(--color-secondary)}
.links span{font:12px monospace;overflow-wrap:anywhere}
@media(max-width:940px){.schema{grid-template-columns:100%}.directory{display:flex;overflow:auto}.directory button{flex:none}}
</style>
