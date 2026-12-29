<script setup>
import { outsideDialog } from '../backdrop.js';
import { ref, watchPostEffect, onUnmounted } from "vue";
import { sessionUser } from "../session.js";
import { send } from "../api.js";
import AppIcon from "./AppIcon.vue";

const props = defineProps({ ready: Boolean });
const emit = defineEmits(["explore"]);
// Newest first. Editions are independent of the server's patch release number.
const editions = [{
  id:"0.1.4-0",tag:"0.1.4",
  cards:[
    {title:"从统计回到原文",text:"逐篇比较实体分布，选择一个类别就能查看它在原文中的位置。",target:"statistics",action:"查看统计"},
    {title:"在原文里校对",text:"完成自动标注后，直接在原文上改签。打开灵动球，逐条核对助手的修改建议。",target:"library",action:"打开文本库"},
    {title:"谁在标注",text:"无人负责的文本首次产生有效标注后，自动归入标注员的任务。团队进度分开显示分配与保存状态。",target:"collaboration",action:"查看团队任务"}
  ]
}, ...[
  ["0.1.3.1","你好，Smark","启用新的图标和字标，拖入多个文件即可开始导入。"],
  ["0.1.3","一起标注","成员登录后可分配文本、提交快照，由另一位成员验收。"],
  ["0.1.2.2","看得见的进度","选择 CSV 导入数量，跟踪导入进度，查看模型峰谷费用估算。"],
  ["0.1.2.1","一批文本，一次选择","文本库支持多选和拖放导入，三列 CSV 单文件最多导入 50,000 份文本。"],
  ["0.1.2","让高频词浮现","关键词按频次呈现，支持查看每日 Token 用量和缓存命中率。"],
  ["0.1.1","从一段原文开始","十一层中文标注覆盖分词、实体、关系和事件等，分段保留原文位置。"]
].map(([tag,title,text],index)=>({id:tag,tag,cards:[{title,text,index:index+3}]}))];
const selected = ref(editions[0]);
const dialog = ref(null);
let prompted = false;
async function show() {
  if (!dialog.value || dialog.value.open) return;
  prompted = true;
  const latest = editions[0];
  selected.value = latest;
  dialog.value.showModal();
  const user = sessionUser.value;
  if (!user || user.seenEditions?.includes(latest.id)) return;
  try {
    await send("/auth/notices/" + latest.id, { userId: user.id });
    user.seenEditions = [...(user.seenEditions || []), latest.id];
  } catch { /* Leave unread on failure. The next session can retry. */ }
}
function promptWhenReady() {
  if (props.ready && dialog.value && !prompted && sessionUser.value &&
      !sessionUser.value.seenEditions?.includes(editions[0].id) && !document.querySelector("dialog:modal")) show();
}
watchPostEffect(promptWhenReady);
document.addEventListener("close", promptWhenReady, true);
onUnmounted(() => document.removeEventListener("close", promptWhenReady, true));
defineExpose({ show });
</script>

<template>
  <dialog ref="dialog" @click="outsideDialog($event, () => dialog.close())" class="bulletin" aria-labelledby="bulletin-title">
    <header>
      <h2 id="bulletin-title">更新日志</h2>
      <button class="dismiss" aria-label="关闭更新日志" @click="dialog.close()"><AppIcon name="close"/></button>
    </header>
    <nav aria-label="版本">
      <button v-for="edition in editions" :key="edition.id" :aria-pressed="edition.id === selected.id"
        @click="selected = edition">{{ edition.tag }}</button>
    </nav>
    <div class="stories" :key="selected.id">
      <article v-for="(card,i) in selected.cards" :key="card.title">
        <div v-if="selected.id === editions[0].id" class="new-poster" aria-hidden="true">
          <svg v-if="i===0" viewBox="0 0 240 148">
            <rect x="26" y="20" width="188" height="108" rx="16" fill="white"/>
            <g v-for="row in 5" :key="row">
              <rect v-for="col in 12" :key="col" :x="40+col*12" :y="23+row*15" width="9" height="10" rx="2" :fill="['#edf3f7','#d1e6ee','#9dc7d8','#5d98b3','#246a8e'][(row*5+col*col+col*row)%5]"/>
            </g>
          </svg>
          <svg v-else-if="i===1" viewBox="0 0 240 148">
            <rect x="44" y="27" width="152" height="94" rx="16" fill="white"/>
            <g v-for="n in 3" :key="n" :transform="'translate(64 '+(46+n*20-16)+')'">
              <circle r="7" :fill="['#536bea','#11ac93','#ef935b'][n-1]"/>
              <path d="M16 0H75" stroke="#d1daee" stroke-width="6" stroke-linecap="round"/>
              <path d="M93 0l4 4 8-9" stroke="#138871" stroke-width="3" fill="none"/>
            </g>
          </svg>
          <svg v-else viewBox="0 0 240 148">
            <rect x="43" y="19" width="154" height="110" rx="20" fill="#fff"/>
            <circle cx="120" cy="64" r="22" fill="#bdd8ff"/><path d="M84 111a36 36 0 0 1 72 0" fill="#5186cc"/>
            <circle cx="154" cy="92" r="14" fill="#d4efe8"/><path d="m147 92 5 5 9-10" stroke="#237366" stroke-width="3" fill="none" stroke-linecap="round"/>
          </svg>
        </div>
        <div v-else class="poster" :style="{backgroundPosition:((card.index??i)%3)*50+'% '+Math.floor((card.index??i)/3)*50+'%'}"></div>
        <div><h3>{{card.title}}</h3><p>{{card.text}}</p>
        <button v-if="card.target" class="explore" @click="dialog.close();emit('explore',card.target)">{{card.action}} <AppIcon name="arrow" :size="16"/></button>
        <a v-else :href="'https://github.com/Ceeyu-iooi/Smark/releases/tag/'+selected.tag" target="_blank" rel="noopener">完整发布说明 ↗</a></div>
      </article>
    </div>
  </dialog>
</template>

<style scoped>
dialog.bulletin { width:min(850px,94vw); max-height:88dvh; padding:clamp(16px,4vw,26px); border:1px solid var(--line); border-radius:var(--radius-card,20px); background:var(--raised); color:var(--text); box-shadow:var(--float); }
header,summary,nav,button { display:flex; align-items:center; gap:10px; }
dialog.bulletin > header { padding:0; border:0; min-height:0; justify-content:space-between; }
h2 { margin:0; font-size:22px; font-weight:700; }
button { border:0; background:var(--bg-subtle); color:var(--text-2); border-radius:var(--radius-input,12px); padding:7px 12px; }
.dismiss { padding:7px; }
nav { margin:10px 0 18px; flex-wrap:wrap; }
nav button { font-size:12px; padding:4px 9px; }
nav button[aria-pressed=true],button:hover { background:var(--accent-soft); color:var(--accent); }
.stories{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,205px),1fr));gap:14px}
article{overflow:hidden;border-radius:18px;background:var(--bg);border:1px solid var(--line);display:flex;flex-direction:column}
article>div:last-child{padding:18px;display:flex;flex:1;flex-direction:column;align-items:start}
.new-poster{aspect-ratio:1.52;background:#e9effb;overflow:hidden}
.new-poster>*{width:100%;height:100%;object-fit:cover}
.poster{aspect-ratio:1.52;background:url('/release-art.png') no-repeat;background-size:302% 308%}
h3{font-size:18px;font-weight:700}
p{line-height:1.75;color:var(--text-2);font-size:14px}
.explore,a{margin-top:auto;font-size:13px}
.explore{background:var(--ink-action);color:var(--on-ink)}
.explore:hover{background:var(--accent);color:white}
@media(min-width:680px){article:only-child{display:grid;grid-template-columns:44% 1fr;align-items:center}}
</style>
