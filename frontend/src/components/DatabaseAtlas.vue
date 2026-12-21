<script setup>
import { ref, computed, nextTick, onUnmounted } from "vue";
import schema from "virtual:smark-schema-atlas";
import { describeTable, neighbors, findTables, drawdbDocument } from "../schemaAtlas.js";
import DatabaseOverview from "./DatabaseOverview.vue";
const query=ref(""), selected=ref("annotationSnapshot"), activeTab=ref("fields"), graphTitle=ref(null);
const graphMode=ref("focus");
const matches=computed(()=>findTables(schema,query.value));
const current=computed(()=>schema.tables.find(t=>t.name===selected.value));
const meta=computed(()=>describeTable(selected.value)), neighborhood=computed(()=>neighbors(schema,selected.value));
const columnCount=schema.tables.reduce((sum,t)=>sum+t.fields.length,0);
function choose(name, moveFocus=false) {
  selected.value=name; activeTab.value="fields";
  if(moveFocus) nextTick(()=>graphTitle.value?.focus());
}
function collect(edges, incoming) {
  const result=new Map();
  for(const r of edges){
    const name=incoming?r.table:r.target;
    if (!result.has(name)) result.set(name,{name, relations:[]});
    result.get(name).relations.push(r);
  }
  return [...result.values()];
}
const sides=computed(()=>[
  {label:"引用本表",direction:"incoming",items:collect(neighborhood.value.incoming,true)},
  {label:"本表指向",direction:"outgoing",items:collect(neighborhood.value.outgoing,false)},
]);
let lastUrl;
onUnmounted(()=>{if(lastUrl)URL.revokeObjectURL(lastUrl);});
function download(){
  if(lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl=URL.createObjectURL(new Blob([JSON.stringify(drawdbDocument(schema),null,2)],{type:"application/json"}));
  const link=document.createElement("a");link.href=lastUrl;link.download="smark-mysql.drawdb.json";link.click();
}
</script>
<template>
  <section class="atlas" aria-labelledby="atlas-title">
    <header class="atlas-hero">
      <div><div class="atlas-kicker">DEVELOPER STUDIO / DATA MODEL</div><h1 id="atlas-title">数据库图谱</h1>
        <p>MySQL 结构定义 · 仅显示已声明的外键，不读取业务数据。</p></div>
      <div class="atlas-counts" aria-label="结构规模">
        <span><b>{{schema.tables.length}}</b>张表</span><span><b>{{columnCount}}</b>个字段</span><span><b>{{schema.relationships.length}}</b>条外键</span>
      </div>
    </header>
    <div class="atlas-body">
      <aside class="atlas-rail" aria-label="表目录">
        <label for="atlas-query">表目录</label>
        <input id="atlas-query" v-model="query" type="search" placeholder="搜索表名、字段或分组" />
        <div class="atlas-table-list"><button v-for="t in matches" :key="t.name" type="button" :aria-pressed="selected===t.name" @click="choose(t.name)">
          <i :style="{'--entity-color':describeTable(t.name).color}"></i><span><strong>{{describeTable(t.name).label}}</strong><code>{{t.name}}</code></span>
        </button><p v-if="!matches.length" role="status">没有匹配的表</p></div>
      </aside>
      <article class="atlas-detail">
        <header class="atlas-detail-head"><div><span class="atlas-kicker">{{meta.group}}</span>
          <h2 ref="graphTitle" tabindex="-1">{{meta.label}}</h2><code>{{current.name}}</code></div>
          <button class="atlas-export" type="button" @click="download">↓ 导出 drawDB</button>
        </header>
        <div class="atlas-switch atlas-map-switch" aria-label="图谱视图">
          <button type="button" :aria-pressed="graphMode==='focus'" @click="graphMode='focus'">当前关系</button>
          <button type="button" :aria-pressed="graphMode==='all'" @click="graphMode='all'">全库拓扑</button>
        </div>
        <DatabaseOverview v-if="graphMode==='all'" :schema="schema" :selected="selected" @choose="choose" />
        <div v-else class="atlas-map" aria-label="当前表的外键邻域">
          <div class="atlas-hub" :style="{'--entity-color':meta.color}"><span>当前表</span><strong>{{meta.label}}</strong>
            <small v-for="r in neighborhood.recursive" :key="r.name">↻ {{r.field}} → {{r.targetField}}</small></div>
          <div v-for="side in sides" :key="side.direction" class="atlas-side" :class="side.direction">
            <div class="atlas-edge-head">{{side.direction==='incoming'?'→':'↗'}} {{side.label}}</div>
            <button v-for="item in side.items" :key="item.name" type="button" @click="choose(item.name,true)">
              <strong>{{describeTable(item.name).label}}</strong><small v-for="r in item.relations" :key="r.name">{{r.field}} → {{r.targetField}}</small>
            </button><small v-if="!side.items.length" class="atlas-none">无外键</small>
          </div>
        </div>
        <div class="atlas-switch" aria-label="结构明细"><button type="button" :aria-pressed="activeTab==='fields'" @click="activeTab='fields'">字段 {{current.fields.length}}</button>
          <button type="button" :aria-pressed="activeTab==='index'" @click="activeTab='index'">索引 {{current.indices.length+1+current.fields.filter(f=>f.unique).length}}</button></div>
        <div class="atlas-scroll">
          <table v-if="activeTab==='fields'" aria-label="字段结构"><thead><tr><th>字段</th><th>MySQL 类型</th><th>约束</th></tr></thead>
            <tbody><tr v-for="f in current.fields" :key="f.name"><th><code>{{f.name}}</code></th>
              <td><code>{{f.type}}{{f.size?'('+f.size+')':''}}{{f.unsigned?' UNSIGNED':''}}</code></td>
              <td><span v-if="current.primary.includes(f.name)" class="atlas-badge">主键</span><span v-if="f.unique" class="atlas-badge">唯一</span>
                <span v-if="schema.relationships.some(r=>r.table===current.name&&r.field===f.name)" class="atlas-badge">外键</span>
                <small>{{f.notNull||current.primary.includes(f.name)?'非空':'可空'}}</small></td></tr></tbody></table>
          <table v-else aria-label="索引结构"><thead><tr><th>索引</th><th>字段顺序</th><th>类型</th></tr></thead><tbody>
            <tr><th>PRIMARY</th><td><code>{{current.primary.join(', ')}}</code></td><td>主键</td></tr>
            <tr v-for="f in current.fields.filter(f=>f.unique)" :key="f.name"><th>{{f.name}}</th><td><code>{{f.name}}</code></td><td>唯一</td></tr>
            <tr v-for="i in current.indices" :key="i.name"><th>{{i.name}}</th><td><code>{{i.declaration}}</code></td><td>{{i.unique?'唯一':i.startup?'启动时申请':'普通'}}</td></tr>
          </tbody></table>
        </div>
        <footer>来源：仓库的 MySQL 建表语句与启动索引定义，非线上库快照。导出后，在本地 drawDB 的 MySQL 图中选择「Import → JSON」。</footer>
      </article>
    </div>
  </section>
</template>
<style scoped>
.atlas-map-switch{margin-top:12px}
.atlas{max-width:1400px;margin:auto;padding:clamp(14px,2.6vw,42px);color:var(--text);line-height:1.5}.atlas *{box-sizing:border-box}.atlas code,.atlas small{color:var(--text-2);font-size:.78rem}.atlas button{color:inherit;font:inherit;cursor:pointer}.atlas button:focus-visible,.atlas input:focus-visible,.atlas h2:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.atlas-hero,.atlas-detail-head,.atlas-counts,.atlas-switch{display:flex;align-items:center;justify-content:space-between;gap:14px}.atlas-hero{margin-bottom:22px;flex-wrap:wrap}.atlas-kicker{font-size:.66rem;font-weight:700;letter-spacing:.16em;color:var(--text-2)}.atlas h1{font-size:clamp(1.85rem,3.2vw,3rem);font-weight:720;margin:.28em 0 .12em;letter-spacing:-.04em}.atlas-hero p,.atlas footer{color:var(--text-2);font-size:.83rem;margin:0}.atlas-counts{gap:20px}.atlas-counts span{display:grid;color:var(--text-2);font-size:.73rem;text-align:right}.atlas-counts b{font-size:1.55rem;font-variant-numeric:tabular-nums;color:var(--text)}
.atlas-body{display:grid;grid-template-columns:minmax(170px,220px) minmax(0,1fr);gap:14px;align-items:start}.atlas-rail,.atlas-detail{min-width:0;background:var(--bg);border:1px solid var(--line);border-radius:16px;padding:18px;box-shadow:var(--paper-shadow)}.atlas-rail label{font-weight:700;font-size:.88rem}.atlas-rail input{width:100%;border-radius:9px;border:1px solid var(--line-strong);background:var(--bg);color:var(--text);padding:8px 10px;font-size:.78rem;margin:10px 0}.atlas-table-list{display:grid;gap:2px;max-height:62vh;overflow:auto;padding:3px}.atlas-table-list button{display:flex;gap:8px;align-items:center;text-align:left;background:transparent;border:1px solid transparent;border-radius:9px;padding:6px}.atlas-table-list strong,.atlas-side strong{display:block;font-weight:650;font-size:.84rem}.atlas-table-list i{width:7px;height:7px;background:var(--entity-color);border-radius:50%;flex:none}.atlas-table-list code{display:block;font-size:.69rem}.atlas-table-list button[aria-pressed=true]{border-color:var(--accent-line);background:var(--accent-soft)}.atlas-table-list button:hover,.atlas-side button:hover{background:var(--bg-hover)}
.atlas-detail{padding:clamp(14px,2vw,28px)}.atlas-detail h2{font-size:1.5rem;letter-spacing:-.04em;margin:2px 0}.atlas-export,.atlas-switch button{border-radius:8px;border:1px solid var(--line-strong);background:var(--bg);padding:6px 12px;font-size:.78rem!important}.atlas-export:hover{background:var(--bg-hover)}
.atlas-map{margin:18px 0;border:1px solid var(--line);border-radius:13px;background-color:var(--bg-subtle);background-image:radial-gradient(var(--line-strong) .9px,transparent .9px);background-size:15px 15px;display:grid;grid-template-areas:"incoming hub outgoing";grid-template-columns:minmax(0,1fr) minmax(0,.95fr) minmax(0,1fr);align-items:center;gap:20px;padding:18px;overflow:hidden}.atlas-hub{grid-area:hub;text-align:center;background:var(--bg);position:relative;z-index:1;display:grid;gap:3px;padding:12px 5px;border:1px solid var(--entity-color);border-radius:11px;box-shadow:var(--paper-shadow)}.atlas-hub span,.atlas-edge-head{color:var(--text-2);font-size:.72rem}.atlas-hub small,.atlas-side small{font:.65rem/1.3 ui-monospace,monospace;overflow-wrap:anywhere}.atlas-side{display:grid;gap:5px;min-width:0;position:relative}.atlas-side.incoming{grid-area:incoming}.atlas-side.outgoing{grid-area:outgoing}.atlas-side:has(button)::after{content:"";position:absolute;top:50%;width:20px;border-bottom:1px solid var(--line-strong)}.atlas-side.incoming::after{left:100%}.atlas-side.outgoing::after{right:100%}.atlas-side button{display:grid;text-align:left;border:1px solid var(--line-strong);border-radius:8px;background:var(--bg);padding:5px 9px}.atlas-none{padding:8px 0}
.atlas-switch{justify-content:flex-start;gap:2px;padding:3px;background:var(--bg-muted);border-radius:9px;width:fit-content}.atlas-switch button{border:0;background:transparent}.atlas-switch button[aria-pressed=true]{background:var(--ink-action);color:var(--on-ink)}.atlas-scroll{overflow-x:auto;margin:10px 0 18px}.atlas table{width:100%;border-collapse:collapse;text-align:left;font-size:.82rem}.atlas th,.atlas td{padding:8px;border-bottom:1px solid var(--line);white-space:nowrap}.atlas th{font-weight:600}.atlas thead th{color:var(--text-2);font-weight:500}.atlas-badge{font-size:.65rem;color:var(--text);margin-right:4px;padding:2px 5px;background:var(--bg-muted);border-radius:4px}.atlas footer{font-size:.73rem}
@media(max-width:760px){.atlas-body{grid-template-columns:1fr}.atlas-table-list{grid-template-columns:repeat(auto-fit,minmax(144px,1fr));max-height:132px}.atlas-map{gap:8px;padding:9px}.atlas-side:has(button)::after{width:8px}.atlas-rail{padding:12px}.atlas-counts{gap:13px}.atlas-detail-head{align-items:flex-start}}@media(max-width:440px){.atlas{padding:10px}.atlas-hero{gap:8px}.atlas-map{grid-template-areas:"hub hub" "incoming outgoing";grid-template-columns:1fr 1fr;align-items:start}.atlas-side:has(button)::after{display:none}.atlas-hub{justify-self:center;width:75%}.atlas th,.atlas td{padding:6px 3px}.atlas-counts span{text-align:left}.atlas-counts b{font-size:1.1rem}}
</style>
