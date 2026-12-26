<script>
// Window lifetime is shorter than a model call. Reopening waits for the same request.
const inFlight=new Map();
</script>
<script setup>
import {computed,ref,nextTick,onMounted,onBeforeUnmount,watch} from "vue";
import {request,send,taskNames,labelNames,entityNames} from "../api.js";
import {sessionUser} from "../session.js";
import ModelPicker from "./ModelPicker.vue";
import OrbFace from "./OrbFace.vue";
import AppIcon from "./AppIcon.vue";

const props=defineProps({document:Object,provider:String,saving:Boolean,providers:Array,layers:Object});
const emit=defineEmits(["close","apply","reload","configure"]);
const chat=ref([]), pending=ref(false), input=ref(""), error=ref(""), proposal=ref(null), log=ref(), field=ref();
const selected=ref(props.provider);
watch(()=>props.providers,rows=>{
  if(!rows.some(row=>row.id===selected.value))selected.value=rows.find(row=>row.id===props.provider)?.id||rows[0]?.id;
},{immediate:true});
const model=computed(()=>props.providers.find(row=>row.id===selected.value));
const sending=ref("");
const panel=ref(), position=ref(null);
let drag, observer;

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

const version=ref(""), ready=ref(false), thinking=ref(false), clearing=ref(false);
const userId=sessionUser.value.id;
const url="/documents/"+props.document.id+"/assistant";
const thread=userId+":"+url;
// JSON in MySQL preserves array order but may reorder keys.
function fingerprint(revision,version,layers){
  return JSON.stringify([revision,version,layers],(_,value)=>value && typeof value==="object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])) : value);
}
const signature=computed(()=>fingerprint(props.document.currentRevisionId,props.document.rowVersion,props.layers));
const suggestions=computed(()=>{
  const first=props.layers.ner?.[0]?.itemText;
  const keyword=props.layers.keywords?.[0]?.itemText;
  return [
    keyword ? "用三句话概括「"+keyword.slice(0,16)+"」在文中的作用" : "用三句话概括这篇文本",
    first ? "核对「"+first.slice(0,16)+"」的类别，修正误标" : "提取文中的命名实体",
    props.layers.segmentation?.length ? "核对分词对应的词性并纠错" : "找出关键词并按重要性排序"
  ];
});
const changes=computed(()=>{
  if(!proposal.value)return [];
  const {task,items}=proposal.value;
  const describe=(item,i)=>({
    name:item.itemText??props.layers.segmentation?.[item.tokenIndex]?.itemText,
    position:task==="keywords"?"排名 "+(i+1):item.tokenIndex!=null?"第 "+(item.tokenIndex+1)+" 词":"第 "+((item.occurrence??0)+1)+" 处",
    label:entityNames[item.label]||labelNames[item.label]||item.label,
    note:[item.suggestion,item.explanation].filter(Boolean).join(" · ")
  });
  const old=(props.layers[task]||[]).map(describe), next=items.map(describe);
  const difference=(rows,base,add)=>{
    const known=new Set(base.map(row=>JSON.stringify(row)));
    return rows.filter(row=>!known.has(JSON.stringify(row))).map(row=>({...row,add}));
  };
  return [...difference(old,next,false),...difference(next,old,true)];
});
async function scrollToLast(){
  await nextTick();
  if(log.value)log.value.scrollTop=log.value.scrollHeight;
}
async function restore(){
  ready.value=false;
  error.value="";
  try{
    if(inFlight.has(thread))await inFlight.get(thread).catch(()=>{});
    const data=await request(url+"?userId="+encodeURIComponent(userId));
    version.value=data.version;
    chat.value=data.lines;
    const endpoint=data.lines.at(-2)?.endpoint;
    const prior=props.providers.find(row=>row.id+"|"+row.baseUrl===endpoint);
    if(prior)selected.value=prior.id;
    const last=data.lines.at(-1)?.proposal;
    proposal.value=last?{task:last.task,items:last.items,before:fingerprint(last.revisionId,last.rowVersion,last.layers)}:null;
    ready.value=true;
    await scrollToLast();
    field.value?.focus({preventScroll:true});
  }catch(failure){error.value=failure.message;}
}
onMounted(()=>{
  observer=new ResizeObserver(fit);
  observer.observe(panel.value);
  window.addEventListener("resize",fit);
  restore();
});
onBeforeUnmount(()=>{
  observer.disconnect();
  window.removeEventListener("resize",fit);
});
async function clearChat(){
  if(!clearing.value){clearing.value=true;return;}
  pending.value=true;
  try{
    await send(url+"/clear",{userId,version:version.value});
    version.value="";
    chat.value=[];
    proposal.value=null;
    error.value="";
  }catch(failure){error.value=failure.message;ready.value=false;}
  finally{pending.value=false;clearing.value=false;}
}
function enter(event){
  if(event.isComposing||event.shiftKey)return;
  event.preventDefault();
  ask();
}
async function ask(){
  if(!ready.value||props.saving||pending.value||!model.value||!input.value.trim())return;
  const message=input.value.trim(), before=signature.value, doc=props.document, target=model.value;
  if(!target.hasApiKey){error.value="请先在模型设置中配置密钥。";return;}
  pending.value=true;
  clearing.value=false;
  error.value="";
  sending.value=message;
  input.value="";
  scrollToLast();
  try{
    const call=send(url,{
      rowVersion:doc.rowVersion,revisionId:doc.currentRevisionId,provider:target.id,
      model:target.model,baseUrl:target.baseUrl,remoteConsent:true,message,layers:props.layers,
      userId,version:version.value,thinking:thinking.value
    });
    inFlight.set(thread,call);
    const result=await call;
    if(!field.value)return;
    version.value=result.version;
    chat.value=[...chat.value.slice(-78),{role:"user",text:message},
      {role:"assistant",text:result.reply,model:target.model,reasoning:result.reasoning}];
    proposal.value=result.task?{...result,before}:null;
  }catch(failure){
    input.value=message;
    error.value=failure.message;
    if(failure.code==="chatConflict")ready.value=false;
  }finally{
    inFlight.delete(thread);
    sending.value="";
    pending.value=false;
    await scrollToLast();
    field.value?.focus({preventScroll:true});
  }
}
const saved=ref("");
function apply(){
  if(props.saving||proposal.value?.before!==signature.value||pending.value)return;
  const turn=version.value;
  emit("apply",proposal.value,(ok,reason)=>{
    if(turn!==version.value)return;
    if(ok){proposal.value=null;saved.value=turn;}
    else error.value=reason||"没有确认保存，请在工作区核对。";
  });
}
async function copy(text){
  try{await navigator.clipboard.writeText(text);}
  catch{error.value="复制失败，请手动选择文字。";}
}
</script>
<template>
  <aside ref="panel" :style="position" class="annotation-chat" aria-label="对话助手" @keydown.esc="emit('close')">
    <header>
      <div class="chat-grip" title="拖动窗口" @pointerdown="startDrag" @pointermove="move" @lostpointercapture="drag=null">
        <AppIcon name="pin" :size="16"/><strong :title="document.title">{{document.title}}</strong>
        <span>{{Object.keys(layers).length}} 层标注</span>
      </div>
      <button v-if="chat.length" class="tool-button" :disabled="pending" title="清空本篇会话" aria-label="清空本篇会话" @click="clearing=!clearing"><AppIcon name="trash" :size="17"/></button>
      <button class="tool-button" title="左右停靠" aria-label="左右停靠" @click="dock"><AppIcon name="panel" :size="17"/></button>
      <button aria-label="关闭助手" class="tool-button" @click="emit('close')"><AppIcon name="close"/></button>
    </header>
    <div v-if="clearing" class="clear-row">删除本篇的个人对话？<button @click="clearing=false">取消</button><button :disabled="pending" @click="clearChat">确认清空</button></div>
    <span v-if="!ready&&!error" role="status">正在加载会话…</span>
    <div ref="log" class="chat-log" role="log" aria-live="polite">
      <section v-if="!chat.length&&!sending&&ready" class="welcome">
        <span class="assistant-orb"><OrbFace state="idle"/></span>
        <h2>今天想聊些什么？</h2>
        <button v-for="(question,i) in suggestions" :key="question" class="chat-choice" :style="{'--i':i}" @click="input=question;field.focus()">{{question}}<AppIcon name="arrow" :size="17"/></button>
      </section>
      <template v-for="(line,i) in chat" :key="i">
        <p v-if="line.role==='user'" class="user">{{line.text}}</p>
        <article v-else class="answer">
          <span class="assistant-orb"><OrbFace state="idle"/></span>
          <div>
            <details v-if="line.reasoning"><summary>思考过程</summary><p>{{line.reasoning}}</p></details>
            <template v-for="(part,k) in line.text.split('&#96;&#96;&#96;')" :key="k">
              <pre v-if="k%2">{{part.trim()}}</pre>
              <p v-else><template v-for="(chunk,j) in part.split('**')" :key="j"><strong v-if="j%2">{{chunk}}</strong><template v-else>{{chunk}}</template></template></p>
            </template>
            <div class="answer-tools"><span>{{line.model}}</span><button @click="copy(line.text)">复制</button>
              <button v-if="i===chat.length-1" :disabled="pending" @click="input=chat[i-1].text;field.focus()">重新提问</button>
            </div>
          </div>
        </article>
      </template>
      <template v-if="sending">
        <p class="user">{{sending}}</p>
        <article class="answer"><span class="assistant-orb working"><OrbFace state="busy"/></span><span role="status">正在回答…</span></article>
      </template>
      <div v-if="proposal&&!sending" class="proposal">
        <strong>{{taskNames[proposal.task]}} · {{proposal.items.length}} 条</strong>
        <p v-if="proposal.before!==signature">当前版本已变化，请重新提问。</p>
        <template v-else-if="changes.length">
          <div v-for="(change,i) in changes" :key="i" class="delta" :class="{add:change.add}">
            <b>{{change.add?"新增":"移除"}}</b>{{change.name}}<em v-if="change.label">{{change.label}}</em>
            <small>{{change.position}} {{change.note}}</small>
          </div>
          <button class="btn btn-primary" :disabled="pending||saving" @click="apply">保存为快照</button>
          <small>包含当前其他图层的改动</small>
        </template>
        <p v-else>与当前标注一致</p>
      </div>
      <p v-if="saved && saved===version" role="status">快照已保存</p>
    </div>
    <div v-if="error" role="alert">{{error}} <button v-if="!ready" @click="restore">重新加载</button></div>
    <form @submit.prevent="ask">
      <textarea ref="field" v-model="input" maxlength="4000" rows="2" aria-label="输入消息" placeholder="询问这篇文本，或聊点别的…" :disabled="pending" @keydown.enter="enter"/>
      <footer>
        <button v-if="!providers.length" type="button" class="chat-new" @click="emit('reload')">重新加载模型</button>
        <div v-else class="picker-shell" :inert="pending"><ModelPicker v-model="selected" :providers="providers" @configure="emit('configure')"/></div>
        <button v-if="['deepseek','aliyun'].includes(selected)" type="button" class="think" :disabled="pending" :aria-pressed="thinking" @click="thinking=!thinking">深度思考</button>
        <button class="send" aria-label="发送" :disabled="!ready||saving||pending||!model||!input.trim()"><AppIcon name="arrow"/></button>
      </footer>
    </form>
    <small class="disclosure" :title="model?.baseUrl">发送将附上原文、标注和相关对话，使用{{model?.name||'模型'}}额度</small>
  </aside>
</template>
<style scoped>
.annotation-chat{
  position:fixed;right:clamp(12px,2vw,32px);bottom:18px;z-index:1050;
  width:min(438px,calc(100vw - 24px));height:min(734px,calc(100dvh - 52px));
  display:flex;flex-direction:column;gap:12px;padding:16px;
  background:radial-gradient(ellipse 92% 50% at 68% 0%,color-mix(in srgb,var(--accent) 10%,transparent),transparent),var(--raised);
  color:var(--text);border:1px solid var(--ring);border-radius:26px;
  box-shadow:0 20px 68px #10245026,0 3px 12px #12254d10;
  font-size:14px;line-height:1.7;overflow-wrap:anywhere;
}
header,footer,.chat-grip,.answer-tools,.clear-row,.delta{display:flex;align-items:center;gap:7px}
header,footer{flex-wrap:nowrap}
button{color:inherit;background:transparent;border:0}
.chat-grip{flex:1;cursor:grab;min-width:0;user-select:none;touch-action:none;padding:7px 10px;
  background:var(--raised);border:1px dashed var(--ring);border-radius:12px;font-size:13px}
.chat-grip:active{cursor:grabbing}
.chat-grip strong,.answer-tools span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chat-grip span,small,.answer-tools,summary{font-size:12px;color:var(--text-2)}
.chat-grip span,.answer-tools button{white-space:nowrap}
.chat-grip svg{color:var(--accent);flex:none}
.clear-row{font-size:13px;justify-content:end}
.clear-row button:last-child,[role=alert]{color:var(--danger,#c13540)}
.chat-log{min-height:0;flex:1;overflow:auto;scrollbar-width:thin;overscroll-behavior:contain;padding:4px}
.welcome{display:grid;gap:10px;align-content:center;min-height:100%;padding:12px}
.welcome h2{text-align:center;font-size:21px;letter-spacing:-.5px;margin:12px 0 22px}
.annotation-chat .assistant-orb{position:relative;inset:auto;justify-self:center}
.chat-choice{display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left;
  background:var(--raised);border-radius:16px;padding:12px 16px;border:1px solid var(--line);box-shadow:0 3px 9px #132a5009}
.chat-choice svg{color:var(--accent);flex:none}
.chat-log p{white-space:pre-wrap;margin:0 0 10px}
.user{width:fit-content;max-width:86%;margin:0 0 20px auto!important;background:var(--accent-soft);border-radius:19px 19px 5px;padding:10px 16px}
.answer{display:grid;grid-template-columns:34px minmax(0,1fr);gap:12px;margin-bottom:22px}
.answer .assistant-orb{transform:scale(.63);margin:-10px}
.answer-tools{gap:10px}
.answer-tools span{margin-right:auto}
.answer-tools button:hover,summary:hover{color:var(--accent)}
details p{font-size:13px;color:var(--text-2);border-left:2px solid var(--ring);padding-left:10px}
summary{margin-bottom:8px;cursor:pointer}
pre,.proposal{background:var(--bg-muted);padding:12px;border-radius:14px}
.proposal button{margin:12px 8px 0 0}
.delta{flex-wrap:wrap;margin-top:8px;font-size:13px}
.delta b,.delta em{border-radius:7px;font-size:12px;padding:2px 7px;font-style:normal;background:var(--accent-soft);color:var(--accent)}
.delta b{background:#ffe6e4;color:#a62a33}
.delta.add b{background:#d9f7ec;color:#086b50}
.delta small{margin-left:auto}
form{border-radius:21px;box-shadow:0 4px 20px #14254a0c;border:1px solid var(--line);background:var(--raised);padding:12px}
form:focus-within{border-color:var(--ring);box-shadow:0 4px 22px #2166f113}
textarea{width:100%;border:0;outline:none;resize:none;background:none;color:inherit;padding:0 4px}
.picker-shell{flex:1;min-width:0}
.picker-shell :deep(.agent-picker-trigger){max-width:100%;font-size:12px;box-shadow:none;padding:6px 9px;min-height:34px;height:auto}
.picker-shell :deep(.agent-picker-trigger small){display:none}
.think,.send{border-radius:30px;background:var(--bg-muted);font-size:12px;white-space:nowrap;padding:7px 11px}
.think[aria-pressed=true]{color:var(--accent);background:var(--accent-soft);box-shadow:inset 0 0 0 1px var(--ring)}
.send{background:var(--accent);color:white;width:36px;height:36px;display:grid;place-items:center;padding:0}
.send svg{rotate:-90deg}
.send:disabled{opacity:.4}
.disclosure{text-align:center;font-size:11px}
@media(max-width:480px),(max-height:500px){
  .annotation-chat{gap:6px;padding:10px;bottom:10px}
  .welcome{padding:4px}
  .chat-grip span{font-size:10px}
  .chat-grip{padding-inline:6px;gap:4px}
  .picker-shell :deep(.agent-picker-trigger span){max-width:16vw}
}
@media(max-height:500px){textarea{height:30px}.welcome h2,.welcome .assistant-orb{display:none}}
@media(prefers-reduced-motion:no-preference){
  :global(html:not([data-motion=reduced]) .annotation-chat .chat-choice){animation:choice-in .38s ease-out backwards;animation-delay:calc(var(--i)*65ms)}
}
@keyframes choice-in{from{opacity:0;translate:0 8px}}
</style>
