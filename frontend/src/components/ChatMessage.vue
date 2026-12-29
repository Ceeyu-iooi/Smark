<script setup>
import {computed,h} from "vue";
import {blocks,inlineParts,tagText,tagCode} from "../chatPresentation.js";
import {taskNames} from "../api.js";
const props=defineProps({line:Object});
// The validated diff carries the same comparison without duplicate provider tables.
const content=computed(()=>blocks(props.line.text).filter(block=>{
  if(!(props.line.proposal||props.line.diff)||!block.table)return true;
  const headings=block.table[0].join(" ");
  return !(/原标签|原标注|原词性|修改前/.test(headings)&&/新标签|新标注|新词性|修改后|建议/.test(headings));
}));
const Inline=({text})=>inlineParts(text).map(({tag,content,bold,code})=>tag
  ?h("span",{class:"chat-tag tag-"+tag,title:tag},tagText(tag))
  :h(bold?"strong":code?"code":"span",content));
</script>
<template>
  <div class="reply-text">
    <template v-for="(block,index) in content" :key="index">
      <pre v-if="block.code!=null">{{block.code}}</pre>
      <div v-else-if="block.table" class="chat-table" tabindex="0">
        <table><tbody>
          <tr v-for="(row,i) in block.table" :key="i">
            <component :is="i?'td':'th'" v-for="(cell,k) in row" :key="k"><Inline :text="cell"/></component>
          </tr>
        </tbody></table>
      </div>
      <h4 v-else-if="block.heading"><Inline :text="block.text"/></h4>
      <p v-else><b v-if="block.marker" class="bullet">{{block.marker.length===1?'•':block.marker}}</b><Inline :text="block.text"/></p>
    </template>
    <section v-if="line.evidence?.length" class="findings">
      <strong>提问时的标注</strong>
      <div v-for="entry in line.evidence" :key="entry.task">
        <b>{{taskNames[entry.task]}}</b> · {{entry.total}} 项
        <small v-if="entry.matches">相关 {{entry.matches}} 项</small>
        <p v-if="entry.labels.length"><span v-for="[key,count] in entry.labels" :key="key"
          class="chat-tag" :class="'tag-'+(tagCode(key)||'other')">{{tagText(key)}} · {{count}}</span></p>
      </div>
    </section>
    <section v-if="line.findings?.length&&!line.proposal&&!line.diff" class="findings">
      <strong>{{taskNames[line.findings[0].task]}}核查 · {{line.findings.length}} 项</strong>
      <div v-for="(row,i) in line.findings" :key="i">
        <b>{{row.word}}</b>
        <span v-if="row.label" class="chat-tag" :class="'tag-'+(tagCode(row.label)||'other')">{{tagText(row.label)}}</span>
        <small>第 {{row.index+1}} {{row.task==='pos'?'词':'项'}}</small>
        <p v-if="row.note">{{row.note}}</p>
      </div>
    </section>
    <p v-if="line.invalidReview || line.rejected?.length" class="warning" role="status">
      {{line.rejected?.map(task=>taskNames[task]).join("、") || "本次建议"}}未能逐项对应原文，已排除。可选择下方单层核查。
    </p>
    <p v-if="line.checked?.length" class="consistent">{{line.checked.map(task=>taskNames[task]).join("、")}}没有返回变更</p>
    <p v-if="line.unchanged" class="consistent">{{taskNames[line.unchanged]}}与提问时的标注一致</p>
  </div>
</template>
<style scoped>
.reply-text{min-width:0}
.reply-text p,.reply-text pre{margin:0 0 8px;line-height:1.75}
.reply-text pre{white-space:pre-wrap;color:var(--text);background:var(--bg-muted);border-radius:10px;padding:10px}
h4{font-weight:650;font-size:15px;margin:16px 0 8px}
h4:first-child{margin-top:0}
.bullet{color:var(--accent);margin-right:7px}
.chat-table,.findings{overflow:auto;max-height:300px;border:1px solid var(--line);border-radius:12px;margin:10px 0;overscroll-behavior:contain}
table{font-size:13px;width:100%}
th,td{min-width:72px;padding:7px 9px;vertical-align:top}
th,.findings>strong{background:var(--raised);white-space:nowrap}
tr+tr,.findings>div{border-top:1px solid var(--line)}
.findings>*{padding:8px 10px;font-size:13px;display:block}
.findings small{float:right;color:var(--text-2)}
.findings p{margin:4px 0 0;color:var(--text-2)}
.warning{color:var(--text-2);padding-left:10px;border-left:2px solid var(--annotation-time);font-size:13px}
.consistent{color:var(--annotation-person)}
</style>
