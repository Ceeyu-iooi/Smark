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
  id:"0.1.3.1-4",tag:"0.1.3.1-4",
  cards:[
    {art:"glass",title:"选中文字，就地标注",text:"点加号，拖选原文。从浮框挑选彩色标签，改完点保存。收起图层就能通读全文。"},
    {art:"queue",title:"这一版，改了哪一处？",text:"打开「对比」查看新增、删除和改动，也可以把两版 JSON 并排核对。"},
    {art:"speed",title:"从一个词看到整篇",text:"查看 19 类实体的分布，沿桑基图追踪词性，点开事件查看人物与经过。"},
    {art:"glass",title:"在画布上设计表结构",text:"开发者中心已接入 drawDB。拖动表、修改字段、导出设计，编辑只保留在浏览器副本。",action:"打开画布",target:"erd"}
  ]
},{
  id: "0.1.3.1-3", tag: "0.1.3.1-3",
  cards: [
    {art:"glass", title:"在原文里改标签", text:"将鼠标停在标注上，展开类别即可修改。改错了可以撤销，核对后再保存。"},
    {art:"queue", title:"从表格跳到代码", text:"在表头筛选类别，双击条目定位到 JSON。切换 Tree 查看层级，回到 Code 编辑副本。"},
    {art:"speed", title:"金额识别，前后两轮对照", text:"查看两份语料的训练曲线与脱敏短句的逐层校验结果。",action:"查看评测",target:"metrics"}
  ]
},{
  id: "0.1.3.1-2", tag: "0.1.3.1-2",
  cards: [
    {art:"glass", title:"逐层校对原文", text:"展开一种标注，只看这一层。双击结果行，直接定位到右侧 JSON。"},
    {art:"queue", title:"把表关系铺开看", text:"从字段找到表，拖动表卡，沿连线核对外键。",action:"打开画布",target:"erd"},
    {art:"speed", title:"先处理未完成的任务", text:"进行中、失败和部分失败的任务集中在「待操作」，完成后自动归档。",action:"查看队列",target:"jobs"}
  ],
},{
  id: "workspace-02", tag: "0.1.3.1-1",
  cards: [
    { art: "speed", title: "看清每轮标注的得失", text: "在同一组短文上对照三种模式，查看人名、身份关系与裁判事件的误标和漏标。", action: "查看标注评测", target: "metrics" },
    { art: "queue", title: "从一张表追到关联字段", text: "搜索表名或字段，沿外键查看引用方向，也可以下载到 drawDB 编辑。", action: "查看表关系", target: "erd" },
    { art: "glass", title: "识别另起一行的姓名", text: "称谓和脱敏姓名分行书写时，本地标注会再检查一次姓名边界。" },
  ],
},{
  id: "workspace-01", tag: "0.1.3.1-0",
  cards: [
    { art: "glass", title: "两种新风格，随明暗切换", text: "试试通透的液态玻璃，或用明黄色的新粗野主义突出按钮和卡片。两种风格都支持深色模式。", action: "选择外观", target: "appearance" },
    { art: "queue", title: "分批看任务，切换更轻快", text: "队列每页显示 25 个任务。筛选或重新排序后，从第一页开始查看。", action: "查看队列", target: "jobs" },
    { art: "speed", title: "工作台加载提速", text: "最近文本、任务与统计合并加载。首次访问后，浏览器可以直接复用未变的脚本和样式。" },
  ],
}];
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
      !sessionUser.value.seenEditions?.includes(editions[0].id) && !document.querySelector("dialog[open]")) show();
}
watchPostEffect(promptWhenReady);
document.addEventListener("close", promptWhenReady, true);
onUnmounted(() => document.removeEventListener("close", promptWhenReady, true));
defineExpose({ show });
</script>

<template>
  <dialog ref="dialog" @click="outsideDialog($event, () => dialog.close())" class="bulletin" aria-labelledby="bulletin-title">
    <header>
      <h2 id="bulletin-title">更新公告</h2>
      <button class="dismiss" aria-label="关闭更新公告" @click="dialog.close()"><AppIcon name="close"/></button>
    </header>
    <nav aria-label="公告版本">
      <button v-for="edition in editions" :key="edition.id" :aria-pressed="edition.id === selected.id"
        @click="selected = edition">{{ edition.tag }}</button>
    </nav>
    <div :key="selected.id">
      <details v-for="(card, index) in selected.cards" :key="card.art" :class="card.art" :open="index === 0">
        <summary>
          <span class="poster" aria-hidden="true"><i></i><i></i><i></i></span>
          <strong>{{ card.title }}</strong>
        </summary>
        <p>{{ card.text }}</p>
        <button v-if="card.target" class="explore" @click="dialog.close(); emit('explore', card.target)">
          {{ card.action }} <AppIcon name="arrow" :size="16"/>
        </button>
      </details>
    </div>
  </dialog>
</template>

<style scoped>
dialog.bulletin { width:min(540px,94vw); max-height:88dvh; padding:clamp(16px,4vw,26px); border:1px solid var(--line); border-radius:var(--radius-card,20px); background:var(--raised); color:var(--text); box-shadow:var(--float); }
header,summary,nav,button { display:flex; align-items:center; gap:10px; }
dialog.bulletin > header { padding:0; border:0; min-height:0; justify-content:space-between; }
h2 { margin:0; font-size:22px; font-weight:700; }
button { border:0; background:var(--bg-subtle); color:var(--text-2); border-radius:var(--radius-input,12px); padding:7px 12px; }
.dismiss { padding:7px; }
nav { margin:10px 0 18px; flex-wrap:wrap; }
nav button { font-size:12px; padding:4px 9px; }
nav button[aria-pressed=true],button:hover { background:var(--accent-soft); color:var(--accent); }
details { border:1px solid var(--line); border-radius:var(--radius-card,16px); margin-top:10px; overflow:hidden; background:var(--bg); }
details[open] { box-shadow:var(--shadow-card); }
summary { list-style:none; padding:12px 16px; cursor:pointer; font-size:15px; }
summary::-webkit-details-marker { display:none; }
summary::after { content:""; margin-left:auto; width:8px; height:8px; border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:rotate(45deg); flex:none; }
details[open] summary::after { transform:rotate(225deg); }
summary:hover { background:var(--bg-subtle); }
p { margin:0 16px 14px; color:var(--text-2); line-height:1.7; font-size:14px; }
.explore { background:var(--ink-action); color:var(--on-ink); margin:0 16px 16px; font-size:13px; }
.explore:hover { background:var(--primary); color:white; }
.poster { position:relative; flex:none; width:76px; height:52px; border-radius:10px; overflow:hidden; background:linear-gradient(130deg,#8acede,#dae5ff 45%,#ffb982); }
.poster i { position:absolute; width:42%; height:58%; top:22%; left:20%; border-radius:4px; transform:rotate(-10deg); background:#305aff; border:1.5px solid #101f43; box-shadow:2px 2px #101f43; }
.glass i:nth-child(2) { transform:rotate(12deg); left:41%; border:1px solid white; background:linear-gradient(120deg,#ffffffcf,#ffffff42); box-shadow:0 4px 8px #2b426532; }
.glass i:last-child { width:21%; height:3px; left:51%; top:39%; transform:rotate(12deg); background:white; border:none; box-shadow:1px 6px #ffffffb0; }
.queue .poster { background:#c8efe4; }
.queue i,.speed i { width:58%; height:13%; top:23%; border:none; background:#12796e; transform:none; box-shadow:none; }
.queue i:nth-child(2) { top:44%; width:45%; }
.queue i:last-child { top:65%; width:28%; }
.speed .poster { background:#e4e6ff; }
.speed i { background:#5954ce; transform:skew(-35deg); width:14%; height:56%; left:22%; }
.speed i:nth-child(2) { left:43%; opacity:.62; }
.speed i:last-child { left:64%; opacity:.35; }
</style>
