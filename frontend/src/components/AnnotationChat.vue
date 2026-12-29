<script>
// Window lifetime is shorter than a model call. Reopening waits for the same request.
const inFlight=new Map();
</script>
<script setup>
import {computed,ref,nextTick,onMounted,onBeforeUnmount,watch} from "vue";
import {request,send,taskNames} from "../api.js";
import {sessionUser} from "../session.js";
import {localCommand,wantsReview,requestedLayers} from "../../../agent/chatCommands.js";
import AnswerTools from "./AnswerTools.vue";
import ReviewPicker from "./ReviewPicker.vue";
import ChatArtifact from "./ChatArtifact.vue";
import {nextQuestions} from "../chatActions.js";
import {toast} from "vue-sonner";
import ChatModel from "./ChatModel.vue";
import ChatMessage from "./ChatMessage.vue";
import {sendChat,playback,reducedMotion} from "../chatStream.js";
import {proposalDiff,tagCode,tagText} from "../chatPresentation.js";
import OrbFace from "./OrbFace.vue";
import AppIcon from "./AppIcon.vue";

const props=defineProps({visible:Boolean,document:Object,provider:String,saving:Boolean,providers:Array,layers:Object});
const emit=defineEmits(["close","apply","reload","configure","action","edit-layer"]);
const pending=ref(false), input=ref(""), error=ref(""), log=ref(), field=ref();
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
  if(!props.visible||!position.value||!panel.value)return;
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

const version=ref(""), ready=ref(false), thinking=ref(false);
const userId=sessionUser.value.id;
const url="/documents/"+props.document.id+"/assistant";
const thread=userId+":"+url;
// JSON in MySQL preserves array order but may reorder keys.
function fingerprint(revision,version,layers){
  return JSON.stringify([revision,version,layers],(_,value)=>value && typeof value==="object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])) : value);
}
const signature=computed(()=>fingerprint(props.document.currentRevisionId,props.document.rowVersion,props.layers));
const suggestions=computed(()=>nextQuestions(props.layers,chat.value));
const lines=ref([]),active=ref("main"),drawer=ref(false),deleting=ref("");
const live=ref(null),saved=ref(null),following=ref(true),drawerButton=ref(),newButton=ref();
let player,clock,closing=false;
const drafts=new Map(), failures=ref(new Map());
const failed=computed(()=>failures.value.get(active.value));
function recoverQuestion(){
  const question=failed.value;
  if(input.value)failures.value.set(active.value,input.value);
  else failures.value.delete(active.value);
  input.value=question;
  field.value?.focus();
}
const topics=computed(()=>{
  const groups=new Map();
  for(let i=0;i<lines.value.length;i+=2){
    const question=lines.value[i], id=question.thread||"main";
    const group=groups.get(id)||{id,title:question.text,rows:[]};
    group.rows.push(question,lines.value[i+1]);
    groups.delete(id);
    groups.set(id,group);
  }
  return [...groups.values()].reverse();
});
const chat=computed(()=>topics.value.find(row=>row.id===active.value)?.rows||[]);
const proposal=computed(()=>chat.value.at(-1)?.proposal);
const stale=computed(()=>{
  const row=proposal.value;
  return !row||fingerprint(row.revisionId,row.rowVersion,row.layers)!==signature.value;
});
const matchesCurrent=computed(()=>{
  const row=proposal.value;
  if(!row || row.revisionId!==props.document.currentRevisionId)return false;
  // POS indices are meaningful only with the exact token sequence used for review.
  const edits=[row,...row.additional||[]];
  if(edits.some(edit=>edit.task==="pos") &&
    fingerprint(null,null,row.layers.segmentation)!==fingerprint(null,null,props.layers.segmentation))return false;
  return proposalDiff(row,props.layers).length===0;
});
const changes=computed(()=>{
  const row=proposal.value;
  return row?proposalDiff(row,row.layers):[];
});
const seconds=ms=>(ms/1000).toFixed(1)+" 秒";
function track(){
  const el=log.value;
  following.value=el.scrollHeight-el.scrollTop-el.clientHeight<48;
}
async function scrollToLast(){
  await nextTick();
  if(log.value&&following.value)log.value.scrollTop=log.value.scrollHeight;
}
function selectTopic(id){
  if(pending.value)return;
  if(active.value!==id){
    if(input.value)drafts.set(active.value,input.value);
    else drafts.delete(active.value);
    input.value=drafts.get(id)||"";
  }
  active.value=id;
  if(ready.value)error.value="";
  drawer.value=false;
  deleting.value="";
  const endpoint=chat.value.at(-2)?.endpoint;
  const prior=props.providers.find(row=>row.id+"|"+row.baseUrl===endpoint);
  if(prior)selected.value=prior.id;
  following.value=true;
  scrollToLast();
  nextTick(()=>field.value?.focus({preventScroll:true}));
}
function newThread(){
  if(!chat.value.length)return selectTopic(active.value);
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  selectTopic([...bytes].map(x=>x.toString(16).padStart(2,"0")).join(""));
}
async function restore(prefer){
  ready.value=false;
  error.value="";
  try{
    if(inFlight.has(thread))await inFlight.get(thread).catch(()=>{});
    const data=await request(url+"?userId="+encodeURIComponent(userId));
    version.value=data.version;
    lines.value=data.lines;
    ready.value=true;
    selectTopic(prefer||topics.value[0]?.id||"main");
  }catch{error.value="会话加载失败，请重新加载。";}
}
onMounted(()=>{
  observer=new ResizeObserver(fit);
  observer.observe(panel.value);
  window.addEventListener("resize",fit);
  restore();
});
onBeforeUnmount(()=>{
  player?.close();
  clearInterval(clock);
  observer.disconnect();
  window.removeEventListener("resize",fit);
});
async function removeTopic(id){
  if(pending.value)return;
  pending.value=true;
  try{
    await send(url+"/clear",{thread:id,userId,version:version.value});
    drafts.delete(id);
    failures.value.delete(id);
    if(active.value===id)input.value="";
    pending.value=false;
    await restore(id===active.value?undefined:active.value);
  }catch(failure){
    drawer.value=false;
    error.value=failure.message;
    ready.value=false;
  }finally{pending.value=false;deleting.value="";}
}
function toggleDrawer(){
  drawer.value=!drawer.value;
  deleting.value="";
  nextTick(()=>(drawer.value?newButton:drawerButton).value?.focus());
}
async function close(){
  if(drawer.value)return toggleDrawer();
  if(closing)return;
  closing=true;
  const panelEl=panel.value;
  let flight;
  const orb=window.document.querySelector(".orb-anchor button");
  if(!reducedMotion()&&orb&&panelEl.animate){
    const from=panelEl.getBoundingClientRect(),to=orb.getBoundingClientRect();
    const x=to.x+to.width/2-from.x-from.width/2, y=to.y+to.height/2-from.y-from.height/2;
    flight=panelEl.animate([
      {transform:"translate(0,0) scale(1)",opacity:1},
      {transform:"translate("+x+"px,"+y+"px) scale(.055)",opacity:0}
    ],{duration:340,easing:"cubic-bezier(.5,.04,.26,1)",fill:"forwards"});
    await flight.finished.catch(()=>{});
  }
  if(panel.value){emit("close");orb?.focus({preventScroll:true});}
  await nextTick();
  flight?.cancel();
  closing=false;
}
watch(()=>props.visible,async visible=>{
  if(!visible)return;
  await nextTick();
  fit();
  scrollToLast();
  field.value?.focus({preventScroll:true});
});
function enter(event){
  if(event.isComposing||event.shiftKey||pending.value)return;
  event.preventDefault();
  ask();
}
const interrupted=ref(null), stopping=ref(false);
let requestId;
function resetStop(){stopping.value=false;requestId=null;}
async function stop(){
  if(!requestId||stopping.value)return;
  const id=requestId;
  stopping.value=true;
  try{
    const response=await send(url+"/stop",{userId,requestId:id});
    if(requestId===id&&!response.stopped){
      stopping.value=false;
      error.value="未确认停止，若仍在生成可再点一次。";
    }
  }catch{
    if(requestId===id){stopping.value=false;error.value="停止请求失败，请重试。";}
  }
}
async function ask(retry){
  if(!ready.value||props.saving||pending.value||!(retry||input.value.trim()))return;
  const previous=chat.value.at(-1)?.view;
  const question=retry||input.value.trim();
  const follow=previous?.kind==="guide" && /^(?:那|然后)?(?:怎么去|在哪里|怎么打开|带我去|打开看看|如何进入|具体呢|怎么操作)[？?。！!]*$/.test(question);
  const message=follow?"本项目"+previous.cards[0].title+"，"+question:question;
  const doc=props.document,target=model.value||{};
  const localOnly=!!localCommand(message)||(!target.hasApiKey&&wantsReview(message));
  if(!localOnly&&!target.hasApiKey){error.value="请先在模型设置中配置密钥。";return;}
  interrupted.value=null;
  requestId=Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  const body={requestId,rowVersion:doc.rowVersion,revisionId:doc.currentRevisionId,provider:target.id,
    model:target.model,baseUrl:target.baseUrl,localOnly,remoteConsent:!localOnly,message,
    layers:JSON.parse(JSON.stringify(props.layers)),userId,thread:active.value,version:version.value,
    thinking:thinking.value&&["deepseek","aliyun"].includes(target.id)};
  pending.value=true;
  following.value=true;
  error.value="";
  sending.value=message;
  if(!retry)input.value="";
  live.value={text:"",reasoning:"",elapsed:0,thinking:body.thinking};
  const start=performance.now();
  clock=setInterval(()=>{if(live.value)live.value.elapsed=performance.now()-start;},100);
  player=playback((reasoning,text,reviewing)=>{
    Object.assign(live.value,{reasoning,text,reviewing});
    scrollToLast();
  },wantsReview(message));
  scrollToLast();
  try{
    const call=sendChat(url,body,player.receive);
    inFlight.set(thread,call);
    const result=await call;
    resetStop();
    error.value="";
    if(!field.value)return;
    await player.finish(result);
    if(!field.value)return;
    version.value=result.version;
    const last=chat.value.at(-1);
    if(last)delete last.proposal;
    const answer={...result,role:"assistant",text:result.reply,model:target.model};
    if(result.task)answer.proposal={task:result.task,items:result.items,additional:result.additional,revisionId:body.revisionId,
      rowVersion:body.rowVersion,layers:body.layers};
    lines.value=[...lines.value.slice(-78),{role:"user",text:message,thread:body.thread,revision:body.revisionId,
      endpoint:localOnly?"local":target.id+"|"+target.baseUrl},answer];
  }catch(failure){
    if(failure.code==="chatStopped"){
      interrupted.value={thread:active.value,question:message,text:live.value?.text||""};
      error.value="";
      return;
    }
    if(!input.value)input.value=message;
    else failures.value.set(active.value,message);
    error.value=failure.code?failure.message:"回复中断，请重新加载会话后核对。";
    if(!failure.code||failure.code==="chatConflict")ready.value=false;
  }finally{
    player.close();
    clearInterval(clock);
    resetStop();
    inFlight.delete(thread);
    live.value=null;
    sending.value="";
    pending.value=false;
    await scrollToLast();
  }
}
function applyManual({task,items},done){
  if(props.saving||pending.value)return;
  emit("apply",{task,items},(ok,reason)=>{
    if(ok)toast.success("已保存修正结果");
    else error.value=reason||"未完成保存，请检查当前草稿。";
    done(ok);
  });
}
function apply(){
  if(props.saving||stale.value||pending.value||!proposal.value)return;
  const turn=proposal.value;
  emit("apply",proposal.value,(ok,reason)=>{
    if(turn!==proposal.value)return;
    if(ok){saved.value=turn;}
    else error.value=reason||"没有确认保存，请在工作区核对。";
  });
}
async function copy(text){
  try{await navigator.clipboard.writeText(text);toast.success("回答已复制");}
  catch{error.value="复制失败，请手动选择文字。";}
}
</script>
<template>
  <aside ref="panel" :style="position" class="annotation-chat" aria-label="对话助手" @keydown.esc.stop="close">
    <header :inert="drawer">
      <button ref="drawerButton" class="tool-button" aria-label="会话管理" title="会话管理" :aria-expanded="drawer" @click="toggleDrawer"><AppIcon name="rows" :size="18"/></button>
      <div class="chat-grip" title="拖动窗口" @pointerdown="startDrag" @pointermove="move" @lostpointercapture="drag=null">
        <AppIcon name="pin" :size="15"/><strong :title="document.title">{{document.title}}</strong>
        <span>{{Object.keys(layers).length}} 层</span>
      </div>
      <button class="tool-button" title="左右停靠" aria-label="左右停靠" @click="dock"><AppIcon name="panel" :size="17"/></button>
      <button aria-label="关闭助手" class="tool-button" @click="close"><AppIcon name="close"/></button>
    </header>
    <span v-if="!ready&&!error" role="status">正在加载会话…</span>
    <div ref="log" class="chat-log" role="log" :inert="drawer" @scroll="track">
      <section v-if="!chat.length&&!sending&&ready&&interrupted?.thread!==active" class="welcome">
        <span class="assistant-orb"><OrbFace state="idle"/></span>
        <h2>今天想聊些什么？</h2>
        <button v-for="(question,i) in suggestions" :key="question" class="chat-choice" :style="{'--i':i}" @click="input=question;field.focus()">
          <AppIcon :name="['paragraphs','ner','pos'][i]" :size="16"/><span>{{question}}</span><AppIcon name="arrow" :size="16"/>
        </button>
      </section>
      <template v-for="(line,i) in chat" :key="i">
        <p v-if="line.role==='user'" class="user"><small v-if="line.revision&&line.revision!==document.currentRevisionId">来自旧修订 · </small>{{line.text}}</p>
        <article v-else class="answer">
          <div class="byline">
            <span class="assistant-orb"><OrbFace state="idle" static/></span><strong>{{line.local?"本地整理":line.model}}</strong>
            <small v-if="line.elapsedMs!=null">{{seconds(line.elapsedMs)}}</small>
          </div>
          <details v-if="line.reasoning"><summary>已思考 {{line.thinkingMs!=null?seconds(line.thinkingMs):''}}</summary><p>{{line.reasoning}}</p></details>
          <details v-if="(line.proposal||line.diff?.length)&&line.text"><summary>查看原回答</summary><ChatMessage :line="line"/></details>
          <ChatMessage v-else :line="line"/>
          <small v-if="line.proposal&&line.rejected?.length">未通过核对，已排除{{line.rejected.map(task=>taskNames[task]).join("、")}}</small>
          <ChatArtifact v-if="line.view" :key="active+version+i" :view="line.view" @action="emit('action',$event)"/>
          <ReviewPicker v-if="i===chat.length-1&&chat[i-1]?.revision===document.currentRevisionId&&!line.proposal&&!line.diff?.length&&wantsReview(chat[i-1]?.text||'')"
            :key="active+version+signature" :layers="layers" :tasks="requestedLayers(chat[i-1].text)" :busy="pending||saving"
            @edit="emit('edit-layer',$event)" @apply="applyManual"/>
          <section v-if="line.proposal || line.diff?.length" class="proposal">
            <strong>{{line.proposal?'核对修改':'历史对照'}} · {{line.proposal?changes.length:line.diff.length}} 项</strong>
            <div class="edits">
              <div v-for="({task,before,after},k) in (line.proposal?changes:line.diff)" :key="k" class="delta">
                <div><b :class="!after?'removed':!before?'added':''">{{taskNames[task]}}{{!after?' · 移除':!before?' · 新增':''}}</b>
                  <strong :title="(after||before).word">{{(after||before).word}}</strong>
                <div class="pair" v-if="before?.label||after?.label">
                  <span v-if="before?.label" class="chat-tag" :class="'tag-'+(tagCode(before.label)||'other')">{{tagText(before.label)}}</span>
                  <AppIcon v-if="before&&after" name="arrow" :size="15"/>
                  <span v-if="after?.label" class="chat-tag" :class="'tag-'+(tagCode(after.label)||'other')">{{tagText(after.label)}}</span>
                </div>
                <small>{{(after||before).position}}</small></div>
                <div v-if="before?.note!==after?.note" class="detail-diff">
                  <span v-if="before?.note">{{before.note}}</span>
                  <AppIcon v-if="before?.note&&after?.note" name="arrow" :size="15"/>
                  <span v-if="after?.note">{{after.note}}</span>
                </div>
              </div>
            </div>
            <p v-if="!line.proposal" class="readonly">仅供回看</p>
            <p v-else-if="saved===line.proposal&&matchesCurrent" class="confirmed" role="status">已保存至原文标注</p>
            <p v-else-if="matchesCurrent" class="confirmed">与当前标注一致</p>
            <p v-else-if="stale">标注版本已变化，请重新核对。</p>
            <template v-else-if="changes.length">
              <p v-if="changes.some(change=>change.task==='segmentation')&&layers.pos">更改分词后，需重新标注词性。</p>
              <button class="apply" :disabled="pending||saving" @click="apply">{{saving?'保存中…':'保存修正结果'}}</button>
              <small>一并保存其他图层的当前改动</small>
            </template>
          </section>
          <AnswerTools :line="line" :chat="chat" :busy="pending||saving||!ready" @copy="copy(line.text)" @retry="ask(chat[i-1].text)"/>
        </article>
      </template>
      <template v-if="interrupted?.thread===active">
        <p class="user">{{interrupted.question}}</p>
        <ChatMessage :line="interrupted"/>
        <small>已停止生成 · 未写入会话</small>
        <button class="text-action" @click="ask(interrupted.question)">重新生成</button>
      </template>
      <div v-if="chat.length&&!pending" class="follow-ups">
        <button v-for="q in suggestions" :key="q" @click="input=q;field.focus()">{{q}} ↗</button>
      </div>
      <template v-if="live">
        <p class="user">{{sending}}</p>
        <article class="answer live" aria-live="off">
          <div class="byline">
            <span class="assistant-orb working"><OrbFace state="busy"/></span>
            <strong>{{live.reviewing?'核对标注':live.text?'正在回答':live.reasoning||live.thinking?'思考中':'正在连接'}}</strong>
            <small>{{seconds(live.elapsed)}}</small>
          </div>
          <details v-if="live.reasoning"><summary>思考过程</summary><p>{{live.reasoning}}</p></details>
          <ChatMessage :line="live"/>
          <small v-if="live.reviewing">正在核对原文位置和标签…</small>
        </article>
      </template>
    </div>
    <div v-if="error" role="alert">{{error}} <button v-if="!ready" @click="restore(active)">重新加载</button></div>
    <div class="recovery" v-if="failed" :inert="drawer">
      <span :title="failed">{{failed}}</span><button @click="recoverQuestion">{{input?'交换草稿':'恢复问题'}}</button>
      <button aria-label="丢弃未发出的问题" @click="failures.delete(active)"><AppIcon name="close" :size="14"/></button>
    </div>
    <form @submit.prevent="ask()" :inert="drawer">
      <textarea ref="field" v-model="input" maxlength="4000" rows="2" aria-label="输入消息" placeholder="询问这篇文本，或聊点别的…" @keydown.enter="enter"/>
      <footer>
        <button v-if="!providers.length" type="button" @click="emit('reload')">重新加载模型</button>
        <ChatModel v-else v-model="selected" :providers="providers" @configure="emit('configure')"/>
        <button v-if="['deepseek','aliyun'].includes(selected)" type="button" class="think" :aria-pressed="thinking" @click="thinking=!thinking">
          <AppIcon name="spark" :size="15"/>深度思考</button>
        <button v-if="live&&requestId" type="button" class="send stop" aria-label="停止生成" :disabled="stopping" @click="stop"><span/></button>
        <button v-else class="send" aria-label="发送" :disabled="!ready||saving||pending||(!model&&!localCommand(input)&&!wantsReview(input))||!input.trim()"><AppIcon name="arrow"/></button>
      </footer>
    </form>
    <small class="disclosure" v-if="localCommand(input||sending)||(!model?.hasApiKey&&wantsReview(input||sending))">在本地查询，不调用模型</small>
    <small v-else class="disclosure" :title="model?.baseUrl">发送将附上原文、标注和相关对话，使用{{model?.name||'模型'}}额度</small>
    <Transition name="drawer">
      <div v-if="drawer" class="drawer-backdrop" @click.self="toggleDrawer">
        <nav aria-label="本篇会话">
          <div class="drawer-title"><strong>本篇会话</strong><button class="tool-button" aria-label="收起会话" @click="toggleDrawer"><AppIcon name="panel" :size="17"/></button></div>
          <button class="start" ref="newButton" :disabled="pending||!ready" @click="newThread"><AppIcon name="plus" :size="16"/>开启新对话</button>
          <p v-if="pending">回复结束后可切换会话</p>
          <p v-else-if="!topics.length">还没有会话</p>
          <section v-for="topic in topics" :key="topic.id" :class="{current:active===topic.id}">
            <button class="topic" :title="topic.title" :disabled="pending||!ready" @click="selectTopic(topic.id)">{{topic.title}}</button>
            <button class="tool-button" :disabled="pending||!ready" aria-label="删除会话" @click="deleting=topic.id"><AppIcon name="trash" :size="15"/></button>
            <div v-if="deleting===topic.id" class="confirm">删除此会话？<button @click="deleting=''">取消</button><button :disabled="pending" @click="removeTopic(topic.id)">删除</button></div>
          </section>
        </nav>
      </div>
    </Transition>
  </aside>
</template>
<style scoped>
.annotation-chat{
  position:fixed;right:clamp(12px,2vw,32px);bottom:18px;z-index:1050;isolation:isolate;overflow:hidden;
  width:min(462px,calc(100vw - 20px));height:min(754px,calc(100dvh - 52px));
  display:flex;flex-direction:column;gap:11px;padding:14px;
  background:radial-gradient(ellipse 84% 32% at 62% 0%,color-mix(in srgb,var(--accent) 7%,transparent),transparent),var(--raised);
  color:var(--text);border:1px solid var(--ring);border-radius:26px;box-shadow:0 20px 68px #10245026,0 3px 12px #12254d10;
  font-size:15px;line-height:1.75;overflow-wrap:anywhere;
}
header,footer,.chat-grip,.byline,.delta>div,.drawer-title,.start,.think,.confirm{display:flex;align-items:center;gap:7px}
header,footer{flex-wrap:nowrap}
button{color:inherit;background:transparent;border:0}
button:disabled{opacity:.48;cursor:default}
button:enabled:hover,summary:hover{color:var(--accent)}
.tool-button{display:grid;place-items:center;width:32px;height:32px;border-radius:10px;flex:none;padding:0}
.tool-button:hover{background:var(--bg-hover)}
.chat-grip{flex:1;cursor:grab;transition:background .16s;min-width:0;user-select:none;touch-action:none;padding:7px 10px;
  background:var(--raised);border:1px solid var(--line);border-radius:12px;font-size:13px}
.chat-grip:active{cursor:grabbing}
.chat-grip strong,.byline strong,.topic{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chat-grip span,small,summary,.drawer-backdrop p{font-size:12px;color:var(--text-2)}
.chat-grip span,.byline small,.delta small:first-of-type{margin-left:auto;white-space:nowrap}
.chat-grip svg,.chat-choice svg{color:var(--accent);flex:none}
.chat-log{min-height:0;flex:1;overflow:auto;scrollbar-width:thin;overscroll-behavior:contain;padding:6px 4px;overflow-anchor:none}
.welcome{display:grid;gap:9px;align-content:center;min-height:100%;padding:12px}
.welcome h2{text-align:center;font-size:22px;letter-spacing:-.5px;margin:12px 0 20px}
.annotation-chat .assistant-orb{position:relative;inset:auto;justify-self:center}
.annotation-chat .welcome .chat-choice{display:flex;align-items:center;gap:10px;text-align:left;min-height:44px;
  background:var(--raised);border-radius:15px;padding:11px 14px;border:1px solid var(--line);box-shadow:0 3px 9px #132a5009}
.chat-choice span{flex:1}
.user{width:fit-content;max-width:86%;margin:0 0 14px auto;white-space:pre-wrap;background:var(--accent-soft);border-radius:19px 19px 5px;padding:9px 15px}
.answer{padding:4px 6px 0;margin:0 0 18px}
.byline{font-size:12px;margin-bottom:10px;min-height:29px}
.byline .assistant-orb{transform:scale(.56);margin:-12px -6px -12px -13px;flex:none}
.live .byline strong{color:var(--accent)}

details p{font-size:13px;color:var(--text-2);border-left:2px solid var(--ring);padding-left:10px;white-space:pre-wrap;margin:6px 0 14px}
summary{margin-bottom:8px;cursor:pointer}
.annotation-chat :deep(.chat-tag){display:inline-block;background:var(--wash,var(--accent-soft));color:var(--tag,var(--accent));font-size:12px;border-radius:7px;padding:1px 6px;margin-inline:2px;font-weight:550}
.proposal{margin:14px 0 10px}
.detail-diff{color:var(--text-2);flex-wrap:wrap}
.delta>div>strong{flex:1;min-width:2em;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.delta .pair{display:flex;align-items:center;gap:2px;min-width:0;max-width:52%}
.delta .pair :deep(.chat-tag){min-width:0;overflow-wrap:anywhere;margin:0}
.delta small{white-space:nowrap;font-size:11px}
.delta .pair svg{flex:none;color:var(--text-2)}
@media(max-width:470px){.delta>div:first-child{gap:4px}.delta .pair :deep(.chat-tag){padding-inline:3px;font-size:11px}.delta b{padding-inline:3px}}
.delta>div:nth-child(2){padding-left:1px;flex-wrap:wrap;font-size:12px}
.delta>div:nth-child(2) svg{color:var(--text-2)}
.answer,.live{background:transparent;border:0;box-shadow:none}
.edits{max-height:240px;overflow:auto;overscroll-behavior:contain;margin:8px 0}
.delta{border-top:1px solid var(--line);padding:9px 0;display:grid;gap:6px;font-size:13px}
.delta b{border-radius:7px;font-size:12px;padding:2px 7px;background:var(--accent-soft);color:var(--accent);flex:none}
.delta .removed{background:#ffe6e4;color:#a62a33}
.delta .added,.confirmed{background:#d9f7ec;color:#086b50}
.delta>small:first-of-type{white-space:normal;margin:0}
.confirmed{padding:6px 10px;border-radius:9px;width:fit-content}
.readonly{color:var(--text-2)}
.proposal p{font-size:13px;margin:6px 0}
.proposal>small{display:block;text-align:center;margin:5px 0 0}
form{position:relative;border-radius:22px;box-shadow:0 4px 20px #14254a0c;border:1px solid var(--line);background:var(--raised);padding:11px;transition:border-color .18s,box-shadow .18s}
form:focus-within{border-color:var(--ring);box-shadow:0 4px 22px #2166f113,0 0 0 2px var(--accent-soft)}
.annotation-chat form textarea,.annotation-chat form textarea:focus-visible{display:block;width:100%;border:0;outline:none!important;box-shadow:none!important;resize:none;background:none;color:inherit;padding:1px 4px;margin:0 0 8px;font:inherit}
.think,.send,.apply,.start{border-radius:99px;white-space:nowrap;font-size:12px;padding:7px 11px;justify-content:center}
.think,.start{border:1px solid var(--line)}
.think[aria-pressed=true]{color:var(--accent);background:var(--accent-soft);border-color:var(--ring)}
.send,.apply,.send:enabled:hover,.apply:enabled:hover{background:var(--accent);color:white}
.send{width:36px;height:36px;display:grid;place-items:center;padding:0;flex:none}
.send svg{rotate:-90deg}
.apply,.start{width:100%;font-size:13px}
.proposal button.apply,.proposal button.apply:enabled:hover,.send.stop{background:#151724;color:#fff}
.stop span{height:13px;width:13px;background:currentColor;border-radius:3px}
.follow-ups{display:flex;align-items:start;flex-direction:column;gap:7px;margin:8px 5px}
.follow-ups button{padding:7px 13px;border-radius:16px;background:var(--bg-muted);font-size:13px;text-align:left;line-height:1.55}
.follow-ups button:hover{background:var(--accent-soft)}
.disclosure{text-align:center;font-size:11px}
.recovery{display:flex;align-items:center;gap:5px;font-size:12px}
.recovery span{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.recovery button{color:var(--accent)}
.drawer-backdrop{position:absolute;inset:0;background:#1524471a;z-index:5}
nav{height:100%;width:min(306px,86%);padding:16px;background:var(--raised);box-shadow:8px 0 35px #1b305318;overflow:auto;overscroll-behavior:contain}
.drawer-title{justify-content:space-between}
.start{margin:15px 0;box-shadow:var(--lift);min-height:40px}
nav section{display:grid;grid-template-columns:minmax(0,1fr) 34px;align-items:center;margin:4px 0;padding:4px;border-radius:12px}
nav section:hover{background:var(--bg-hover)}
nav section.current{background:var(--accent-soft);color:var(--accent)}
.topic{padding:7px 9px;text-align:left}
.confirm{grid-column:1/-1;justify-content:flex-end;font-size:12px}
.confirm button:last-child,[role=alert]{color:var(--danger,#bc2945)}
[role=alert]{max-height:85px;overflow:auto;font-size:13px;line-height:1.6}
@media(max-width:480px),(max-height:500px){
  .annotation-chat{gap:7px;padding:10px;bottom:10px;right:10px}
  .welcome{padding:4px}
  .chat-grip{padding-inline:6px;gap:4px}
  .think{gap:4px;padding-inline:7px}
  .answer{padding:4px 5px}
  .chat-grip span{font-size:11px}
}
@media(max-width:360px){.think svg,.chat-grip span{display:none}}
@media(max-height:500px){textarea{height:30px}.welcome h2,.welcome .assistant-orb{display:none}}
@media(prefers-reduced-motion:no-preference){
  :global(html:not([data-motion=reduced]) .annotation-chat .chat-choice){animation:choice-in .38s ease-out backwards;animation-delay:calc(var(--i)*65ms)}
  :global(html:not([data-motion=reduced]) .annotation-chat .live .byline strong){animation:pulse-chat 1.6s ease-in-out infinite alternate}
  :global(html[data-motion=reduced] .annotation-chat .drawer-backdrop),:global(html[data-motion=reduced] .annotation-chat .drawer-backdrop nav){transition:none!important}
  .drawer-enter-active,.drawer-leave-active{transition:opacity .23s ease}
  .drawer-enter-active nav,.drawer-leave-active nav{transition:transform .23s cubic-bezier(.18,.8,.22,1)}
  .drawer-enter-from,.drawer-leave-to{opacity:0}
  .drawer-enter-from nav,.drawer-leave-to nav{transform:translateX(-100%)}
}
@keyframes pulse-chat{to{opacity:.53}}
@keyframes choice-in{from{opacity:0;translate:0 8px}}
</style>
