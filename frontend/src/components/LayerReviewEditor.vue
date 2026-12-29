<script setup>
import { computed, nextTick, ref, watch } from "vue";
import { issueNames, layerLabels, roleNames, sourceSelection } from "../editableReview.js";
import { taskNames, entityNames, labelNames } from "../api.js";
import { parseWords } from "../manualDraft.js";
const props=defineProps({task:String,text:String,items:Array,raw:Array,issues:Array,editable:Boolean,editing:Boolean,segmentation:Array,pickedIssue:Object});
const emit=defineEmits(["edit","replace","locate","confirm"]);
const chars=computed(()=>Array.from(props.text));
const issues=computed(()=>props.issues||[]);
const pending=computed(()=>issues.value.filter(i=>!i.reviewed).length);
const name=code=>entityNames[code]||labelNames[code]||code;
const labelOptions=computed(()=>layerLabels[props.task]);
const limit=ref(12),form=ref(null),formError=ref(""),partition=ref(""),partitionOpen=ref(false);
const ordinary=()=>!["segmentation","paragraphs","pos"].includes(props.task);
watch([()=>props.task,()=>props.text],()=>{form.value=null;partitionOpen.value=false;limit.value=12;formError.value="";});
const rangeForm=ref(null);
watch(form, async value=>{
  if(!value)return;
  await nextTick();
  const node=rangeForm.value;
  if(!node || value!==form.value)return;
  const control=(value.start!=null && node.querySelector("select, input[aria-label='标注类别']")) || node.querySelector("input");
  control?.focus({preventScroll:true});
  node.scrollIntoView({block:node.offsetHeight>window.innerHeight/2 ? "start" : "center",behavior:"instant"});
});
function ensureEditing(){if(!props.editing)emit("edit");}
function newForm(issue){
  if(!ordinary()) {
    ensureEditing();
    if(props.task!=="pos")openPartition();
    return;
  }
  const existingIndex=issue&&props.items?.findIndex(item=>item.spans?.some(s=>s.start===issue.start&&s.end===issue.end));
  if(Number.isInteger(existingIndex)&&existingIndex>=0){existing(existingIndex);return;}
  ensureEditing();
  formError.value="";
  form.value={index:-1,start:issue?.start??null,end:issue?.end??null,label:"",suggestion:"",explanation:"",roles:[]};
  if(props.task==="relations")form.value.roles=["subject","object"].map(key=>({key,start:null,end:null}));
}
watch(()=>props.pickedIssue,issue=>{if(issue&&props.editable)newForm(issue);},{immediate:true});
function existing(index){
  ensureEditing();
  const row=props.items[index],span=row.spans?.[0];if(!span)return;
  if(props.task==="pos"){return;}
  formError.value="";
  const roles=[];
  if(props.task==="relations")for(const key of ["subject","object"])for(const s of row[key]?.spans||[])roles.push({key,start:s.start,end:s.end});
  if(props.task==="events")for(const [key,values] of Object.entries(row.roles||{}))for(const v of values)for(const s of v.spans||[])roles.push({key,start:s.start,end:s.end});
  form.value={index,start:span.start,end:span.end,label:row.label||"",suggestion:row.suggestion||"",explanation:row.explanation||"",roles};
}
function submit(){
  const f=form.value,selected=sourceSelection(props.text,f.start,f.end);formError.value="";
  if(!selected){formError.value="请选择有效的原文范围。";return;}
  const task=props.task,row={...selected};
  if(task==="keywords")delete row.occurrence;
  if(!["keywords","paragraphs"].includes(task)){
    if(!f.label?.trim()||f.label.length>80||(labelOptions.value&&!labelOptions.value.includes(f.label))){formError.value="请选择或填写合法类别。";return;}
    row.label=f.label.trim();
  }
  if(task==="errors")Object.assign(row,{suggestion:f.suggestion,explanation:f.explanation});
  if(["relations","events"].includes(task)){
    const roles={};
    for(const role of f.roles){
      const value=sourceSelection(props.text,role.start,role.end);
      if(!roleNames[role.key]||!value){formError.value="请选择角色的确切原文位置。";return;}
      (roles[role.key]??=[]).push({itemText:value.itemText,occurrences:[value.occurrence]});
    }
    if(task==="relations"){
      for(const key of ["subject","object"]){
        const values=roles[key]||[];
        if(!values.length||values.some(v=>v.itemText!==values[0].itemText)){
          formError.value="请为主体与客体分别指定一个词面，可保留同一词面的多个原文位置。";return;
        }
        row[key]={itemText:values[0].itemText,occurrences:[...new Set(values.flatMap(v=>v.occurrences))]};
      }
    }else row.roles=roles;
  }
  const rows=[...(props.raw||[])];
  if(task==="keywords"&&rows.length>=10&&f.index<0){formError.value="关键词最多 10 项。";return;}
  if(["sentiment","intent","semantic"].includes(task) && props.items?.some((item,index)=>
    index!==f.index && item.spans.some(s=>s.start<f.end && f.start<s.end))){
    formError.value="范围与已有标注重叠，请调整位置或修改已有标注。";return;
  }
  if(f.index<0)rows.push(row);else rows[f.index]=row;
  if(new Set(rows.map(r=>JSON.stringify(r))).size!==rows.length){formError.value="该标注已存在。";return;}
  ensureEditing();
  emit("replace",rows,{start:f.start,end:f.end});form.value=null;
}
function remove(index){ensureEditing();const rows=[...(props.raw||[])];rows.splice(index,1);emit("replace",rows);}
function openPartition(){
  ensureEditing();
  formError.value="";partitionOpen.value=true;
  if(props.task==="segmentation")partition.value=(props.raw?.length?props.raw.map(x=>x.itemText):chars.value.filter(c=>!/\s/u.test(c))).join("\n");
  else {
    let cursor=0;
    partition.value=(props.raw?.length?props.raw.map(r=>{const start=cursor;cursor+=Array.from(r.itemText).length;return start; }):[0]).join(", ");
  }
}
function savePartition(){
  if(props.task==="segmentation"){
    const parsed=parseWords(props.text,partition.value);if(parsed.error){formError.value=parsed.error;return;}
    ensureEditing();emit("replace",parsed.words);
  }else{
    const starts=partition.value.split(/[,，\s]+/u).filter(Boolean).map(Number);
    if(!starts.length||starts[0]!==0||starts.some((start,i)=>!Number.isSafeInteger(start)||start<0||start>=chars.value.length||(i&&start<=starts[i-1]))){formError.value="起点应从 0 开始、按原文顺序严格递增。";return;}
    ensureEditing();
    emit("replace",starts.map((start,i)=>({itemText:chars.value.slice(start,starts[i+1]??chars.value.length).join("")})));
  }
  formError.value="";partitionOpen.value=false;
}
function selectPos(index,label){
  if(label!==""&&!labelOptions.value.includes(label))return;
  ensureEditing();
  const rows=props.segmentation.map((_,i)=>({tokenIndex:i,label:props.raw?.[i]?.label||""}));
  rows[index].label=label;emit("replace",rows);
}
const rangeLabel=(start,end)=>chars.value.slice(start,end).join("");
const caption=item=>name(item.label)||"";
</script>
<template>
  <section class="layer-review-editor">
    <strong v-if="issues.length">{{ pending ? "生成完成 · 待复核" : "已人工核对" }}</strong>
    <strong v-else>{{ taskNames[task] }} · 人工标注</strong>
    <p v-if="pending" class="caption">{{ issues.length-pending }} 处已核对 · {{ pending }} 处待复核。可先保存现有结果。</p>
    <p v-else-if="issues.length" class="caption">共 {{ issues.length }} 处，均已核对。</p>
    <p v-else class="caption">选择原文位置或直接填写证据，编辑后由保存操作确认。</p>
    <form v-if="editable && form" ref="rangeForm" class="manual-review-form" @submit.prevent="submit">
      <p v-if="formError" role="alert" class="caption">{{ formError }}</p>
      <p class="caption">原文位置（0 起始、含起点不含终点；emoji 为一个字符）</p>
      <div class="manual-range"><label>起点<input v-model.number="form.start" type="number" min="0" :max="chars.length-1" class="form-control form-control-sm" required aria-label="原文起点"></label>
        <label>终点<input v-model.number="form.end" type="number" :min="1" :max="chars.length" class="form-control form-control-sm" required aria-label="原文终点"></label></div>
      <p class="caption range-preview">{{ rangeLabel(form.start,form.end) }}</p>
      <label v-if="labelOptions">类别<select v-model="form.label" class="form-select form-select-sm" required aria-label="标注类别"><option value="">选择类别</option><option v-for="code in labelOptions" :key="code" :value="code">{{ name(code) }}</option></select></label>
      <label v-else-if="['relations','events'].includes(task)">类别<input v-model="form.label" maxlength="80" class="form-control form-control-sm" required aria-label="标注类别"></label>
      <template v-if="task==='errors'">
        <label>修改建议<input v-model="form.suggestion" class="form-control form-control-sm" maxlength="1000" placeholder="留空表示删除"></label>
        <label>说明<textarea v-model="form.explanation" class="form-control form-control-sm" maxlength="1000"/></label>
      </template>
      <template v-if="['relations','events'].includes(task)">
        <div v-for="(role,i) in form.roles" :key="i" class="manual-range">
          <label v-if="task==='events'">角色<select v-model="role.key" class="form-select form-select-sm"><option v-for="(title,key) in roleNames" :value="key">{{ title }}</option></select></label>
          <span v-else>{{ roleNames[role.key] }}</span>
          <label>起点<input v-model.number="role.start" class="form-control form-control-sm" type="number" min="0" required></label>
          <label>终点<input v-model.number="role.end" class="form-control form-control-sm" type="number" min="1" required></label>
          <button type="button" class="text-action" @click="form.roles.splice(i,1)">移除位置</button>
        </div>
        <button v-if="task==='events'" type="button" class="text-action" @click="form.roles.push({key:'subject',start:null,end:null})">添加角色</button>
        <template v-else><button type="button" class="text-action" @click="form.roles.push({key:'subject',start:null,end:null})">添加主体位置</button>
          <button type="button" class="text-action" @click="form.roles.push({key:'object',start:null,end:null})">添加客体位置</button></template>
      </template>
      <button class="text-action" type="submit">应用修改</button><button type="button" class="text-action" @click="form=null">取消</button>
    </form>
    <section v-if="issues.length" class="review-issues">
      <article v-for="(issue,index) in issues.slice(0,limit)" :key="issue.start+':'+issue.end+':'+issue.reason" class="review-issue">
        <button type="button" class="evidence-entry" @click="emit('locate',issue)">
          <small>{{ issue.reviewed?'已核对':issueNames[issue.reason] }} · {{ issue.start+1 }}–{{ issue.end }}</small>
          <span>{{ rangeLabel(issue.start,issue.end) }}</span>
        </button>
        <div v-if="editable" class="review-actions">
          <button type="button" class="text-action" @click="newForm(issue)">标注此处</button>
          <button type="button" class="text-action" @click="emit('confirm',{issue,reviewed:!issue.reviewed})">{{ issue.reviewed?'恢复待核对':'确认无误' }}</button>
        </div>
      </article>
      <button v-if="issues.length>limit" type="button" class="text-action" @click="limit+=12">显示更多疑点</button>
    </section>
    <template v-if="editable">
      <button v-if="['segmentation','paragraphs'].includes(task)" type="button" class="text-action" @click="openPartition">修改{{ taskNames[task] }}</button>
      <template v-else-if="task==='pos'">
        <p v-if="!segmentation?.length" class="caption">请先切换到分词层，人工确认分词；未填完的词性不会被错误标为成功。</p>
        <div v-for="(token,i) in segmentation?.slice(0,limit)" :key="i" class="manual-pos-row">
          <span>{{ token.itemText }}</span><select class="form-select form-select-sm" :aria-label="'词性 '+(i+1)" :value="raw?.[i]?.label||''" @change="selectPos(i,$event.target.value)">
            <option value="">未标注</option><option v-for="code in labelOptions" :key="code" :value="code">{{ name(code) }}</option>
          </select>
        </div>
        <button v-if="segmentation?.length>limit" type="button" class="text-action" @click="limit+=12">显示更多分词</button>
      </template>
      <template v-else>
        <button type="button" class="text-action" @click="newForm()">新增标注</button>
        <div class="review-items">
          <article v-for="(item,i) in items?.slice(0,limit)" :key="item.itemId" class="review-issue">
            <button type="button" class="evidence-entry" @click="emit('locate',item.spans?.[0])"><small>{{ caption(item) }}</small><span>{{ item.itemText }}</span></button>
            <div class="review-actions"><button class="text-action" type="button" @click="existing(i)">修改</button><button class="text-action" type="button" @click="remove(i)">移除</button></div>
          </article>
          <button v-if="items?.length>limit" type="button" class="text-action" @click="limit+=12">显示更多候选</button>
        </div>
      </template>
      <form v-if="partitionOpen" class="manual-review-form" @submit.prevent="savePartition">
        <label>{{ task==='segmentation'?'每行一个词（完整覆盖原文）':'各段起点（0 起始码点、用逗号分隔）' }}<textarea v-model="partition" class="form-control" rows="5"/></label>
        <button class="text-action" type="submit">应用修改</button><button class="text-action" type="button" @click="partitionOpen=false">取消</button>
      </form>
      <p v-if="formError && !form" role="alert" class="caption">{{ formError }}</p>
    </template>
  </section>
</template>
<style scoped>
.review-issues,.review-items{max-height:min(38vh,320px);overflow:auto;margin-block:8px;}
.review-issue{border-top:1px solid var(--line);padding:6px 0;}
.evidence-entry{display:grid;width:100%;text-align:left;border:0;background:none;color:var(--text);padding:3px;}
.evidence-entry span{overflow-wrap:anywhere;white-space:pre-wrap;max-height:4.4em;overflow:auto;}
.review-actions{display:flex;gap:10px;flex-wrap:wrap;}
.manual-review-form{display:grid;gap:8px;margin-top:8px;}
.range-preview{max-height:6em;overflow:auto;overflow-wrap:anywhere;white-space:pre-wrap;}
.manual-review-form label{min-width:0;flex:1;font-size:12px;}
.manual-range,.manual-pos-row{display:flex;gap:6px;align-items:center;}
.manual-pos-row span{flex:1;min-width:0;overflow-wrap:anywhere;}
.manual-pos-row select{width:55%;}
</style>
