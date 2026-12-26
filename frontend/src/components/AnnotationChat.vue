<script setup>
import {computed,ref,nextTick,onMounted} from "vue";
import {request,send,taskNames} from "../api.js";
import OrbFace from "./OrbFace.vue";
import AppIcon from "./AppIcon.vue";

const props=defineProps({document:Object,provider:String,layers:Object});
const emit=defineEmits(["close","apply"]);
const chat=ref([]), pending=ref(false), input=ref(""), error=ref(""), proposal=ref(null), log=ref(), field=ref();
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
onMounted(()=>field.value.focus());
async function ask(){
  if(pending.value||!input.value.trim())return;
  const message=input.value.trim(), before=signature.value, doc=props.document;
  const history=chat.value.slice(-6);
  pending.value=true;
  error.value="";
  try{
    const settings=await request("/settings/model");
    const model=settings.providers.find(row=>row.id===props.provider);
    if(!model?.hasApiKey)throw new Error("请先在模型设置中配置密钥。");
    if(!field.value || before!==signature.value)throw new Error("标注已变化，请核对后再发送。");
    if(!confirm("将原文、当前标注和最近 3 轮对话发送至 "+model.name+"（"+model.baseUrl+"，"+model.model+"），会消耗 API 额度。确认有权发送这些内容？"))return;
    const result=await send("/documents/"+doc.id+"/assistant",{
      rowVersion:doc.rowVersion,revisionId:doc.currentRevisionId,provider:props.provider,
      model:model.model,baseUrl:model.baseUrl,remoteConsent:true,message,layers:props.layers,history
    });
    chat.value.push({role:"user",text:message},{role:"assistant",text:result.reply});
    input.value="";
    proposal.value=result.task?{...result,before}:null;
    await nextTick();
    if(log.value)log.value.scrollTop=log.value.scrollHeight;
  }catch(failure){error.value=failure.message;}
  finally{pending.value=false;}
}
function apply(){
  if(proposal.value?.before!==signature.value||pending.value)return;
  emit("apply",proposal.value);
  proposal.value=null;
}
</script>
<template>
  <aside class="annotation-chat" aria-label="标注助手" @keydown.esc="emit('close')">
    <span class="assistant-orb" :class="{working:pending}"><OrbFace :state="pending?'busy':'idle'"/></span>
    <header><strong>标注助手</strong><button aria-label="关闭助手" class="tool-button" @click="emit('close')"><AppIcon name="close"/></button></header>
    <div class="chat-source">{{document.title}} · {{Array.from(document.revision.textBody).length}} 字 · {{Object.keys(layers).length}} 层</div>
    <div ref="log" class="chat-log" aria-live="polite">
      <p v-for="(line,i) in chat" :key="i" :class="line.role">{{line.text}}</p>
      <template v-if="!chat.length">
        <button v-for="question in suggestions" :key="question" class="chat-choice" :disabled="pending" @click="input=question;field.focus()">{{question}}</button>
      </template>
      <div v-if="proposal" class="proposal">
        <strong>{{taskNames[proposal.task]}} · {{proposal.items.length}} 条</strong>
        <p v-if="proposal.before!==signature">当前版本已变化，请重新提问。</p>
        <template v-else-if="changes.length">
          <div v-for="(change,i) in changes" :key="i">{{change}}</div>
          <button class="btn btn-primary" :disabled="pending" @click="apply">应用到草稿</button>
        </template>
        <p v-else>与当前标注一致</p>
      </div>
    </div>
    <span v-if="pending" role="status">正在处理，关闭窗口不会取消已发出的调用。</span>
    <span v-if="error" role="alert">{{error}}</span>
    <form @submit.prevent="ask">
      <textarea ref="field" class="form-control" v-model="input" maxlength="1000" rows="2" aria-label="询问当前文本" placeholder="例如，把第一处“星桥”改为地点" :disabled="pending" @keydown.ctrl.enter.prevent="ask"/>
      <footer><small>{{provider}} · 发送将使用 API 额度</small><button class="btn btn-primary" :disabled="pending||!input.trim()">发送</button></footer>
    </form>
  </aside>
</template>
