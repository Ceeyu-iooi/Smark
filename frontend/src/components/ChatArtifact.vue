<script setup>
import {computed,ref} from "vue";
import {actions} from "../../../agent/appGuide.js";
import {canInspect,inspectWorkspace} from "../workspaceTools.js";
import {taskNames,request} from "../api.js";
import {tagText,tagCode} from "../chatPresentation.js";
import AppIcon from "./AppIcon.vue";
const emit=defineEmits(["action"]);
const props=defineProps({view:Object});
const results=ref({});
async function inspect(action){
  if(results.value[action]?.busy)return;
  results.value[action]={busy:true};
  try {
    results.value[action]={counts:await inspectWorkspace(action,request)};
  } catch {
    results.value[action]={error:"当前数据暂不可用，请确认登录后重试。"};
  }
}
const limit=ref(6),kind=ref("all");
function choose(value){kind.value=value;limit.value=6;}
const roles={subject:"参与者",object:"对象",time:"时间",location:"地点",cause:"起因",result:"结果"};
const phrase=entries=>entries?.map(entry=>entry.itemText).join("、");
const graph=computed(()=>kind.value==="all"?
  [...props.view.events,...props.view.relations]:props.view[kind.value]);
const json=computed(()=>JSON.stringify({revisionId:props.view.revisionId,layers:props.view.layers},null,2));
const size=computed(()=>new Blob([json.value]).size);
function download(){
  const url=URL.createObjectURL(new Blob([json.value],{type:"application/json;charset=utf-8"}));
  const a=document.createElement("a");
  a.href=url;a.download="annotations.json";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
</script>
<template>
  <section v-if="view.kind==='guide'" class="guides">
    <article v-for="card in view.cards" :key="card.title">
      <strong>{{card.title}}</strong>
      <p>{{card.body}}</p>
      <div class="steps"><span v-for="step in card.steps" :key="step">{{step}}</span></div>
      <div class="guide-metrics" v-if="results[card.action]?.counts" role="status">
        <div v-for="[name,n] in results[card.action].counts" :key="name"><small>{{name}}</small><strong>{{n.toLocaleString()}}</strong></div>
      </div>
      <small v-if="results[card.action]?.error" role="status">{{results[card.action].error}}</small>
      <div class="guide-actions">
      <button v-if="canInspect(card.action)" :disabled="results[card.action]?.busy" @click="inspect(card.action)">
        {{results[card.action]?.busy?"读取中…":results[card.action]?.counts?"刷新数据":"读取当前数据"}}
      </button>
      <button v-if="Object.hasOwn(actions,card.action)" @click="emit('action',card.action)">{{actions[card.action]}} <AppIcon name="arrow" :size="14"/></button>
      </div>
    </article>
  </section>
  <section v-if="view.kind==='file'&&Object.keys(view.layers).length" class="artifact">
    <button class="file-row" @click="download">
      <span class="file-icon">{ }</span>
      <span>annotations.json<small>{{Object.keys(view.layers).length}} 个图层 · {{size.toLocaleString()}} B</small></span>
      <b>下载 ↓</b>
    </button>
  </section>
  <section v-if="view.kind==='graph'&&graph.length" class="artifact">
    <header>事件与关系 <small>{{view.events.length}} 个事件 · {{view.relations.length}} 条关系</small></header>
    <div class="graph-tabs" role="group" aria-label="显示内容" v-if="view.events.length&&view.relations.length">
      <button v-for="(name,key) in {all:'全部',events:'事件',relations:'关系'}" :key="key"
        :aria-pressed="kind===key" @click="choose(key)">{{name}}</button>
    </div>
    <template v-for="(row,i) in graph.slice(0,limit)" :key="kind+i">
      <div class="edge" v-if="row.subject && row.object" :title="row.itemText">
        <span>{{row.subject.itemText}}</span><small>{{tagText(row.label)}} <AppIcon name="arrow" :size="14"/></small><span>{{row.object.itemText}}</span>
      </div>
      <details v-else :open="i===0">
        <summary><b>{{row.itemText}}</b> <span class="chat-tag">{{tagText(row.label)}}</span></summary>
        <div class="event-path" v-if="row.roles?.subject?.length || row.roles?.object?.length">
          <template v-if="row.roles.subject?.length">
            <span>{{phrase(row.roles.subject)}}</span><i aria-hidden="true"></i>
          </template>
          <strong>{{row.itemText}}</strong>
          <template v-if="row.roles.object?.length">
            <i aria-hidden="true"></i><span>{{phrase(row.roles.object)}}</span>
          </template>
        </div>
        <template v-for="(name,key) in roles" :key="key">
          <div v-if="key!=='subject'&&key!=='object'&&row.roles?.[key]?.length" class="branch">
            <small>{{name}}</small><span v-for="(entry,j) in row.roles[key]" :key="j">{{entry.itemText}}</span>
          </div>
        </template>
      </details>
    </template>
    <button v-if="graph.length>limit" @click="limit+=10">展开更多</button>
  </section>
  <section v-if="['meaning','layers'].includes(view.kind)&&view.groups.length" class="artifact">
    <details v-for="(group,i) in view.groups" :key="group.key" :open="i===0">
      <summary>{{taskNames[group.key]}} · {{group.total}} 项</summary>
      <div class="excerpt" v-for="(row,k) in group.rows" :key="k">
        <small>{{k+1}}{{row.occurrence!=null?' · 第 '+(row.occurrence+1)+' 处':''}}</small>
        <span v-if="row.label" class="chat-tag" :class="'tag-'+(tagCode(row.label)||'other')">{{tagText(row.label)}}</span> {{row.itemText}}
        <div v-if="row.source&&row.target">{{row.source}} → {{row.target}}</div>
        <div v-for="(entries,role) in row.roles" :key="role">{{roles[role]}} · {{phrase(entries)}}</div>
        <div v-if="row.suggestion">建议改为 {{row.suggestion}}</div>
      </div>
      <small v-if="group.total>group.rows.length">已显示前 {{group.rows.length}} 项</small>
    </details>
  </section>
</template>
<style scoped>
.guide-actions,.guide-metrics{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.guide-metrics{padding:12px 0 0;font-variant-numeric:tabular-nums}
.guide-metrics>div{flex:1;display:grid;padding-left:8px;border-left:2px solid var(--accent-soft)}
.guide-metrics small{font-size:12px;color:var(--text-2)}
.guide-metrics strong{font-size:19px}
.guides article{border-top:1px solid var(--line);padding:14px 0;font-size:14px;line-height:1.65}
.guides p{margin:5px 0 10px;color:var(--text-2)}
.steps,.guides button{display:flex;gap:7px;align-items:center;flex-wrap:wrap;font-size:12px}
.steps{color:var(--text);overflow-wrap:anywhere}
.steps span+span:before{content:"→";margin-right:7px;color:var(--text-2)}
.guides button{margin-top:10px;color:var(--accent);background:var(--accent-soft);padding:6px 12px;border-radius:18px;font-weight:550}
.guides button:hover{background:var(--accent);color:white}

.graph-tabs{display:flex;gap:4px;margin-top:8px}
.graph-tabs button{border-radius:16px;padding:5px 12px;font-size:12px;color:var(--text-2)}
.graph-tabs button[aria-pressed=true]{background:var(--accent-soft);color:var(--accent)}
.excerpt small{margin-bottom:5px}
.artifact:has(.file-row){border:1px solid var(--line);border-radius:16px;padding:12px 14px}
.artifact{overflow:auto;max-height:320px;padding:6px 0;margin-block:10px;background:var(--raised);font-size:13px}
header,.file-row,.edge,.branch{display:flex;align-items:center;gap:10px}
header,.file-row{justify-content:space-between;font-weight:600}
button{border:0;background:none;color:var(--accent)}
.file-row{width:100%;text-align:left;color:var(--text);padding:0}
.file-icon{background:var(--accent-soft);font:600 16px monospace;padding:10px;border-radius:12px;color:var(--accent)}
.file-row b{margin-left:auto;color:var(--accent)}
small{display:block;color:var(--text-2);font-size:12px;font-weight:400}
summary{cursor:pointer;font-weight:550}
details,.excerpt,.edge{padding-block:7px}
.edge{justify-content:center;text-align:center}
.edge small{display:flex;align-items:center;color:var(--accent)}
.edge span,.branch span{border-radius:9px;padding:3px 8px;background:var(--accent-soft);color:var(--accent)}
.edge span:last-child,.branch span{background:#138e7c17;color:color-mix(in srgb,var(--text) 38%,#11a48f)}
.event-path{display:flex;justify-content:center;align-items:center;text-align:center;overflow-wrap:anywhere;margin:12px 0}
.event-path span,.event-path strong{border-radius:10px;padding:6px 9px;max-width:38%;background:var(--accent-soft);color:var(--accent)}
.event-path span:last-child{background:#138e7c17;color:color-mix(in srgb,var(--text) 38%,#11a48f)}
.event-path strong{background:var(--accent);color:white}
.event-path i{min-width:13px;max-width:33px;flex:1;height:1px;background:var(--accent);position:relative}
.event-path i::after{content:"";position:absolute;top:-3px;right:2px;border:solid var(--accent);border-width:1px 1px 0 0;width:7px;height:7px;transform:rotate(45deg)}
.branch{flex-wrap:wrap;border-left:2px solid var(--ring);padding:4px 10px;margin-left:6px}
.excerpt+.excerpt,details+details{border-top:1px solid var(--line)}
</style>
