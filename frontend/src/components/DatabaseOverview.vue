<script setup>
import {computed} from "vue";
import {describeTable} from "../schemaAtlas.js";
const props=defineProps({schema:{type:Object,required:true},selected:{type:String,required:true}});
const emit=defineEmits(["choose"]);
const width=172, height=46, stepX=238, stepY=70;
const nodes=computed(()=>{
  const lanes=new Map();
  return props.schema.tables.map(table=>{
    const meta=describeTable(table.name), lane=meta.lane;
    const row=lanes.get(lane)??0;lanes.set(lane,row+1);
    return {name:table.name,...meta,x:20+stepX*lane,y:42+row*stepY};
  });
});
const bounds=computed(()=>[Math.max(...nodes.value.map(n=>n.x))+width+30,Math.max(...nodes.value.map(n=>n.y))+height+24]);
const groups=computed(()=>[...new Map(nodes.value.map(n=>[n.lane,n])).values()]);
const paths=computed(()=>{
  const index=new Map(nodes.value.map(n=>[n.name,n]));
  return props.schema.relationships.map((r,i)=>{
    const a=index.get(r.table),b=index.get(r.target),active=a.name===props.selected||b.name===props.selected;
    const sy=a.y+height/2+(i%4-1.5)*4, ty=b.y+height/2+(i%4-1.5)*4;
    let d;
    if(a===b) {
      const x=a.x+width;d=`M ${x},${sy-9} c 30,-10 30,26 0,17`;
    } else if(a.lane===b.lane) {
      const x=a.x+width, offset=20+3*(i%5);
      d=`M ${x},${sy} C ${x+offset},${sy} ${x+offset},${ty} ${x},${ty}`;
    } else {
      const left=a.lane<b.lane, x=a.x+(left?width:0),bx=b.x+(left?0:width),mx=(x+bx)/2;
      d=`M ${x},${sy} C ${mx},${sy} ${mx},${ty} ${bx},${ty}`;
    }
    return {id:r.name,d,active,label:`${a.name}.${r.field} → ${b.name}.${r.targetField}`};
  }).sort((a,b)=>Number(a.active)-Number(b.active));
});
</script>
<template>
  <div class="schema-overview" tabindex="0" aria-label="全库实体关系图，可横向滚动">
    <svg :viewBox="'0 0 '+bounds.join(' ')" role="group" aria-label="按业务域排列的物理表，点击表突出相邻外键">
      <text v-for="g in groups" :key="g.lane" :x="g.x" y="24" class="domain">{{g.group}}</text>
      <g v-for="p in paths" :key="p.id" :class="['relation',{active:p.active}]"><title>{{p.label}}</title><path :d="p.d" /></g>
      <g v-for="n in nodes" :key="n.name" role="button" tabindex="0" :aria-pressed="selected===n.name" :aria-label="n.label+' '+n.name"
        :transform="'translate('+n.x+','+n.y+')'" class="node" @click="emit('choose',n.name)" @keydown.enter.prevent="emit('choose',n.name)" @keydown.space.prevent="emit('choose',n.name)">
        <rect :width="width" :height="height" rx="7"/><circle cx="12" cy="15" r="3.6" :fill="n.color" />
        <text x="22" y="19" class="entity-name">{{n.label}}</text><text x="12" y="35" class="entity-key">{{n.name}}</text>
      </g>
    </svg>
  </div>
</template>
<style scoped>
.schema-overview{overflow:auto;max-width:100%;margin:12px 0 18px;border:1px solid var(--line);border-radius:12px;background:var(--bg-subtle)}svg{display:block;width:100%;min-width:730px;height:auto}.domain{fill:var(--text-2);font-size:12px;font-weight:650}.relation path{fill:none;stroke:var(--line-strong);stroke-width:1.35}.relation.active path{stroke:var(--accent);stroke-width:2}.node{cursor:pointer}.node rect{fill:var(--bg);stroke:var(--line-strong);stroke-width:1}.node[aria-pressed=true] rect{fill:var(--accent-soft);stroke:var(--accent);stroke-width:2}.node:focus-visible rect{stroke:var(--text);stroke-width:2.5}.node:hover rect{stroke:var(--accent)}.entity-name{fill:var(--text);font-size:13px;font-weight:650}.entity-key{fill:var(--text-2);font:10px ui-monospace,monospace}
</style>
