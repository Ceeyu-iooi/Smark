<script setup>
import {onBeforeUnmount} from "vue";
import {anchorPanel} from "../floating.js";
import {useWorkspaceTable} from "../workspaceTable.js";
import SortHeader from "./SortHeader.vue";
import { computed, ref, watch } from 'vue';
import { taskNames, entityNames, labelNames } from '../api.js';
import ResultEditor from './ResultEditor.vue';
const editor = ref(null);
import FrequencyDetails from './FrequencyDetails.vue';

const props=defineProps({doc:Object, initialTask:String});
defineEmits(['back','locate']);
const filter=ref(''), page=ref(1), task=ref(props.initialTask || 'ner');
const snapshot=computed(()=>props.doc.snapshot);
const layers=computed(()=>Object.entries(snapshot.value?.layers||{}).filter(([,layer])=>layer.status==='success'));
const rows=computed(()=>layers.value.flatMap(([key,layer])=>(layer.result?.items||[]).map(item=>({
  key,item,label:entityNames[item.label]||labelNames[item.label]||item.label||'—',
  text:item.itemText||[item.subject?.itemText,item.object?.itemText].filter(Boolean).join(' → ')||JSON.stringify(item.roles||item),
  range:(item.spans||[]).map(span=>'['+span.start+', '+span.end+')').join(' ')
}))));
const list=ref()
let release;
function placeList(event){
  const anchor=event.currentTarget;
  list.value.ontoggle=e=>{
    release?.();
    if(e.newState==="open")release=anchorPanel(anchor,list.value);
  };
}
onBeforeUnmount(()=>release?.());
const category=ref('');
const filtered=computed(()=>rows.value.filter(row=>!filter.value||filter.value===row.key));
const categories=computed(()=>[...new Set(filtered.value.map(row=>row.label))]);
const selectedRows=computed(()=>filtered.value.filter(row=>!category.value||category.value===row.label));
const {rows:visible,columns,order}=useWorkspaceTable(selectedRows,{text:"内容",range:"码点区间"});
watch(visible,()=>page.value=1);
watch([filter,()=>props.doc.id],()=>category.value='');
watch([category,filter,()=>props.doc.id],()=>page.value=1);
const types=computed(()=>['keywords','pos','ner','sentiment','intent','errors'].filter(key=>rows.value.some(row=>row.key===key)));
watch(types,keys=>{if(!keys.includes(task.value))task.value=keys[0]}, {immediate:true});
const details=computed(()=>rows.value.filter(row=>row.key===task.value).map(({item},index)=>({item,index})));
watch(filter,()=>page.value=1);
function download(){
  // Quoting alone does not stop spreadsheets from interpreting formula prefixes.
  const cell=value=>'"'+String(value).replace(/^[\s]*[=+@-]/,"'$&").replaceAll('"','""')+'"';
  const lines=[['图层','类别','内容','码点区间','条目 JSON','快照'],...visible.value.map(r=>[taskNames[r.key],r.label,r.text,r.range,JSON.stringify(r.item),props.doc.currentSnapshotId])];
  const url=URL.createObjectURL(new Blob(['\ufeff'+lines.map(line=>line.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='annotations-'+props.doc.currentSnapshotId+'.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
</script>
<template>
<section class="text-insights">
  <header class="section-header"><h1>{{doc.title}}</h1><button class="btn btn-primary" @click="$emit('back')">打开标注工作区</button></header>
  <p v-if="!snapshot">保存当前修订的标注后，可查看统计并导出表格。</p>
  <template v-else>
    <div class="team-counts"><article v-for="(n,key) in {'原文字符':Array.from(doc.revision.textBody).length,'已保存图层':layers.length,'标注条目':rows.length,'实体条目':rows.filter(r=>r.key==='ner').length}" :key="key">{{key}}<strong>{{n.toLocaleString()}}</strong></article></div>
    <section class="surface" v-if="types.length">
      <h2>标注详情</h2>
      <div v-slide class="segments"><button v-for="key in types" :key="key" :aria-pressed="task===key" @click="task=key">{{taskNames[key]}}</button></div>
      <FrequencyDetails :key="task" :task="task" :rows="details" :tokens="snapshot?.layers?.segmentation?.result?.items" :focused-ids="[]" @focus="$emit('locate',{task,itemId:$event.itemId,focusStart:$event.focusStart})"/>
    </section>
    <section class="surface results-panel">
      <header class="results-heading">
        <h2>结构化结果 <span class="result-total">{{ visible.length.toLocaleString() }}</span></h2>
        <details class="export-choices">
          <summary class="btn btn-primary">导出 ⌄</summary>
          <div>
            <button class="btn btn-primary" :disabled="!visible.length" @click="download">导出筛选结果 CSV</button>
            <a :href="'/api/v1/documents/'+doc.id+'/exports/'+doc.currentSnapshotId+'?format=json'">完整 JSON ↗</a>
          </div>
        </details>
      </header>
      <div class="result-split"><div class="table-responsive">
        <table class="table results-table" role="table">
          <caption class="visually-hidden">当前筛选的结构化标注，区间使用从零开始、左闭右开的 Unicode 码点</caption>
          <thead role="rowgroup"><tr role="row"><th scope="col"><select aria-label="筛选图层" v-model="filter"><option value="">全部图层</option><option v-for="[key] in layers" :key="key" :value="key">{{ taskNames[key] }}</option></select></th>
          <th scope="col"><button aria-label="筛选类别" popovertarget="label-list" @click="placeList">{{category||'全部类别'}} ⌄</button>
            <div id="label-list" ref="list" popover>
              <button @click="category='';list.hidePopover()">全部类别</button>
              <button v-for="name in categories" :key="name" @click="category=name;list.hidePopover()">
                <span class="result-label" :style="{'--hue':(name.charCodeAt(0)*71+name.length*37)%360}">{{ name }}</span>
              </button>
            </div>
          </th><SortHeader :columns="columns" :order="order"/></tr></thead>
          <tbody role="rowgroup"><tr role="row" v-for="r in visible.slice((page-1)*40,page*40)" :key="r.key+r.item.itemId" tabindex="0" @keydown.enter="editor.locate(r)" @dblclick="editor.locate(r)">
            <td role="cell" class="result-layer">{{ taskNames[r.key] }}</td>
            <td role="cell" class="result-category"><span class="result-label" :style="{'--hue':(r.label.charCodeAt(0)*71+r.label.length*37)%360}">{{ r.label }}</span></td>
            <td role="cell" class="result-body">{{ r.text }}</td><td role="cell" class="result-range"><span aria-hidden="true" class="mobile-range-label">码点 </span>{{ r.range || '—' }}</td>
          </tr></tbody>
        </table>
      </div>
      <ResultEditor ref="editor" :key="doc.id+':'+doc.currentSnapshotId" :rows="rows"/>
      </div>
      <p v-if="!visible.length" class="muted result-empty" role="status">没有符合条件的标注条目。</p>
      <div class="result-pagination" aria-label="结果分页">
        <button class="text-action" :disabled="page===1" @click="page--">上一页</button>
        <span aria-live="polite">{{page}} / {{Math.max(1,Math.ceil(visible.length/40))}}</span>
        <button class="text-action" :disabled="page*40>=visible.length" @click="page++">下一页</button>
      </div>
    </section>
  </template>
</section>
</template>
<style scoped>
.results-heading, .results-heading h2, .result-filters, .result-pagination { display:flex; align-items:center; }
.results-heading { justify-content:space-between; gap:12px; }
.results-heading h2 { gap:8px; margin:0; }
.result-total { font:500 .75rem/1.5 system-ui; font-variant-numeric:tabular-nums; background:var(--bg-muted); color:var(--text-2); border-radius:var(--r); padding:2px 7px; }
.result-filters { flex-wrap:wrap; gap:8px 18px; padding-block:16px; }
.result-filters label { min-width:0; display:inline-flex; align-items:center; gap:6px; font-size:.8rem; color:var(--text-2); }
.result-filters select { min-width:0; max-width:15rem; }
.results-panel .results-table { width:100%; margin:0; font-variant-numeric:tabular-nums; }
.results-table th { color:var(--text-2); font-size:.8rem; font-weight:500; }
.results-table tbody tr:focus-within, .results-table tbody tr:hover { background:var(--bg-subtle); }
.results-table td { vertical-align:top; }
.results-table .result-label { display:inline-block; max-width:100%; }
.results-table .result-body { min-width:9rem; }
.results-table .result-range { color:var(--text-2); font: .8rem/1.65 ui-monospace,monospace; }
.mobile-range-label { display:none; }
.result-empty { text-align:center; margin:1.5rem 0; }
.result-pagination { justify-content:flex-end; gap:14px; margin-top:12px; font-size:.8rem; font-variant-numeric:tabular-nums; }
.results-panel :is(select,summary,button,a):focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
@media(max-width:640px) {
  .results-panel .results-table, .results-table tbody { display:block; width:100%; min-width:0; position:relative; }
  .results-table thead tr {display:flex;gap:8px}
  .results-table thead th:nth-child(n+3){display:none}
  .results-table tbody tr { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:start; gap:6px 10px; padding:12px 0; border-top:1px solid var(--line); }
  .results-panel .results-table td { min-width:0; max-width:none; border:0; padding:0; background:none; }
  .result-layer { color:var(--text-2); font-size:.8rem; align-self:center; }
  .result-category { text-align:end; }
  .result-body { grid-column:1/-1; font-weight:500; }
  .result-range { grid-column:1; }
  .mobile-range-label { display:inline; font-family:system-ui,sans-serif; }
  .result-filters { align-items:stretch; gap:8px; }
  .result-filters label { flex:1; display:grid; }
  .result-filters select { max-width:100%; width:100%; }
  .result-pagination { justify-content:space-between; }
}

.results-heading{margin-bottom:14px}
.results-table th{position:sticky;top:0;z-index:2;background:var(--raised)}
.results-table th :is(button,select){border:0;background:var(--bg-muted);color:var(--text);border-radius:8px;padding:7px;white-space:nowrap}
#label-list{inset:auto;margin:0;background:var(--raised);border:1px solid var(--line);padding:6px;border-radius:12px;width:190px;max-height:248px;box-shadow:var(--paper-shadow)}
#label-list button{display:block;text-align:left;background:transparent;width:100%}
#label-list button:hover{background:var(--bg-muted)}
</style>
