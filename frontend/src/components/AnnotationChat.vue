<script setup>
import {computed,ref,nextTick,onMounted,onBeforeUnmount,watch} from "vue";
import {request,send,taskNames} from "../api.js";
import OrbFace from "./OrbFace.vue";
import AppIcon from "./AppIcon.vue";

const props=defineProps({document:Object,provider:String,saving:Boolean,providers:Array,layers:Object});
const emit=defineEmits(["close","apply","reload"]);
const chat=ref([]), pending=ref(false), input=ref(""), error=ref(""), proposal=ref(null), log=ref(), field=ref();
const selected=ref(props.provider);
watch(()=>props.providers,rows=>{
  if(!rows.some(row=>row.id===selected.value))selected.value=rows.find(row=>row.id===props.provider)?.id||rows[0]?.id;
},{immediate:true});
const model=computed(()=>props.providers.find(row=>row.id===selected.value));
const sending=ref("");
const panel=ref(), position=ref(null);
let drag, observer, endpoint;

// Keep the orb and the full composer inside the viewport after a resize.
function place(x,y){
  const {offsetWidth,offsetHeight}=panel.value;
  position.value={
    left:Math.max(12,Math.min(x,window.innerWidth-offsetWidth-12))+"px",
    top:Math.max(36,Math.min(y,window.innerHeight-offsetHeight-12))+"px",
    right:"auto",bottom:"auto"
  };
}
function fit(){
  if(!position.value||!panel.value)return;
  place(panel.value.offsetLeft,panel.value.offsetTop);
}
function startDrag(event){
  if(!event.isPrimary||event.button!==0)return;
  event.currentTarget.setPointerCapture(event.pointerId);
  drag={id:event.pointerId,x:event.clientX-panel.value.offsetLeft,y:event.clientY-panel.value.offsetTop};
}
function move(event){
  if(drag?.id===event.pointerId)place(event.clientX-drag.x,event.clientY-drag.y);
}
function dock(){
  place(panel.value.offsetLeft > 16 ? 12 : window.innerWidth,panel.value.offsetTop);
}
function resetChat(){
  endpoint=undefined;
  chat.value=[];
  proposal.value=null;
  error.value="";
}
const modelKey=computed(()=>JSON.stringify([selected.value,model.value?.model]));
watch(modelKey,resetChat);
const signature=computed(()=>JSON.stringify([props.document.rowVersion,props.layers]));
const suggestions=computed(()=>[
  props.layers.ner?.length?"核对命名实体，修正错标和漏标":"提取文中的命名实体",
  props.layers.segmentation?.length?"核对每个词的词性":"提取能概括全文的关键词",
  "检查错别字并给出修改建议"
]);
const summarize=(item,index)=>[
  item.tokenIndex!=null?'第 '+(item.tokenIndex+1)+' 词':'',
  proposal.value.task==='keywords'?'排名 '+(index+1):'',
  item.itemText??props.layers.segmentation?.[item.tokenIndex]?.itemText,
  proposal.value.task!=='keywords' && item.occurrence!=null?'第 '+(item.occurrence+1)+' 处':'',item.label,item.suggestion,item.explanation].filter(Boolean).join(' · ');
const changes=computed(()=>{
  if(!proposal.value)return [];
  const {task,items}=proposal.value;
  const old=props.layers[task]||[];
  const difference=(rows,base,sign)=>{
    const known=new Set(base.map(summarize));
    return rows.map(summarize).filter(value=>!known.has(value)).map(value=>sign+value);
  };
  return [...difference(old,items,"− "),...difference(items,old,"+ ")];
});
onMounted(()=>{
  observer=new ResizeObserver(fit);
  observer.observe(panel.value);
  window.addEventListener("resize",fit);
  field.value.focus({preventScroll:true});
});
onBeforeUnmount(()=>{
  observer.disconnect();
  window.removeEventListener("resize",fit);
});
async function scrollToLast(){
  await nextTick();
  if(log.value)log.value.scrollTop=log.value.scrollHeight;
}
function enter(event){
  if(event.isComposing||event.shiftKey)return;
  event.preventDefault();
  ask();
}
async function ask(){
  if(props.saving||pending.value||!model.value||!input.value.trim())return;
  const message=input.value.trim(), before=signature.value, doc=props.document;
  const history=chat.value.slice(-6), chosen=model.value, key=modelKey.value;
  pending.value=true;
  error.value="";
  try{
    const settings=await request("/settings/model");
    const target=settings.providers.find(row=>row.id===chosen?.id);
    if(!target?.hasApiKey)throw new Error("请先在模型设置中配置密钥。");
    if(key!==modelKey.value||target.model!==chosen.model||(endpoint && endpoint!==target.baseUrl))throw new Error("模型配置已变化，请刷新页面后再试。");
    if(props.saving || !field.value || before!==signature.value)throw new Error("标注已变化，请核对后再发送。");
    const context=history.length?"、最近 "+history.length/2+" 轮对话":"";
    if(!confirm("将原文、当前标注"+context+"和本次问题发送至 "+target.name+"（"+target.baseUrl+"，"+target.model+"），会消耗 API 额度。确认有权发送这些内容？"))return;
    endpoint=target.baseUrl;
    sending.value=message;
    input.value="";
    scrollToLast();
    const result=await send("/documents/"+doc.id+"/assistant",{
      rowVersion:doc.rowVersion,revisionId:doc.currentRevisionId,provider:target.id,
      model:target.model,baseUrl:target.baseUrl,remoteConsent:true,message,layers:props.layers,history
    });
    if(!field.value)return;
    if(key!==modelKey.value)throw new Error("对话模型已变化，已忽略此前的回复。");
    chat.value.push({role:"user",text:message},{role:"assistant",text:result.reply});
    proposal.value=result.task?{...result,before}:null;
  }catch(failure){input.value=message;error.value=failure.message;}
  finally{
    sending.value="";
    pending.value=false;
    await scrollToLast();
    field.value?.focus({preventScroll:true});
  }
}
function apply(){
  if(props.saving||proposal.value?.before!==signature.value||pending.value)return;
  emit("apply",proposal.value);
  proposal.value=null;
}
</script>
<template>
  <aside ref="panel" :style="position" class="annotation-chat" aria-label="标注助手" @keydown.esc="emit('close')">
    <span class="assistant-orb" :class="{working:pending}"><OrbFace :state="pending?'busy':'idle'"/></span>
    <header>
      <strong class="chat-grip" title="拖动窗口" @pointerdown="startDrag" @pointermove="move" @lostpointercapture="drag=null">
        <span aria-hidden="true">⠿</span> 标注助手
      </strong>
      <button class="tool-button" title="左右停靠" aria-label="左右停靠" @click="dock"><AppIcon name="panel"/></button>
      <button aria-label="关闭助手" class="tool-button" @click="emit('close')"><AppIcon name="close"/></button></header>
    <div class="chat-source">{{document.title}} · {{Array.from(document.revision.textBody).length}} 字 · {{Object.keys(layers).length}} 层</div>
    <div ref="log" class="chat-log" role="log" aria-live="polite">
      <p v-for="(line,i) in chat" :key="i" :class="line.role">{{line.text}}</p>
      <template v-if="!chat.length&&!sending">
        <p class="assistant">想核对哪处标注？</p>
        <button v-for="question in suggestions" :key="question" class="chat-choice" :disabled="pending" @click="input=question;field.focus()">{{question}}</button>
      </template>
      <template v-if="sending">
        <p class="user">{{sending}}</p>
        <p class="assistant" role="status">正在核对文本…</p>
      </template>
      <div v-if="proposal&&!sending" class="proposal">
        <strong>{{taskNames[proposal.task]}} · {{proposal.items.length}} 条</strong>
        <p v-if="proposal.before!==signature">当前版本已变化，请重新提问。</p>
        <template v-else-if="changes.length">
          <div v-for="(change,i) in changes" :key="i">{{change}}</div>
          <button class="btn btn-primary" :disabled="pending||saving" @click="apply">应用到草稿</button>
        </template>
        <p v-else>与当前标注一致</p>
      </div>
    </div>
    <span v-if="error" role="alert">{{error}}</span>
    <form @submit.prevent="ask">
      <textarea ref="field" class="form-control" v-model="input" maxlength="1000" rows="2" aria-label="询问当前文本" placeholder="例如，把第一处“星桥”改为地点" :disabled="pending" @keydown.enter="enter"/>
      <footer>
        <button v-if="!providers.length" type="button" class="chat-new" @click="emit('reload')">重新加载模型</button>
        <select v-else v-model="selected" aria-label="对话模型" :disabled="pending" title="切换模型将开始新对话">
          <option v-for="row in providers" :key="row.id" :value="row.id">{{row.name}} · {{row.model}}{{row.hasApiKey?'':'（未配置）'}}</option>
        </select>
        <button v-if="chat.length" type="button" class="chat-new" :disabled="pending" @click="resetChat">新对话</button>
        <button class="btn btn-primary" :disabled="saving||pending||!model||!input.trim()">发送</button></footer>
      <small>{{pending?"关闭窗口不会取消已发送的请求":"发送会消耗 API 额度 · Shift + Enter 换行"}}</small>
    </form>
  </aside>
</template>
