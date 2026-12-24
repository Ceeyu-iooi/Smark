<script setup>
import { computed, onUnmounted, ref, watch } from "vue";
import AnnotationCanvas from "./AnnotationCanvas.vue";
import Distribution from "./Distribution.vue";
import { request, taskNames } from "../api.js";
const emit = defineEmits(["loaded"]);
const props = defineProps({ documentId: String, snapshotId: String });
const data = ref(null),
  busy = ref(false),
  error = ref("");
let sequence = 0;
async function load() {
  const current = ++sequence;
  data.value = null;
  busy.value = true;
  error.value = "";
  try {
    const result = await request(`/documents/${props.documentId}`);
    if (current !== sequence) return;
    if ((result.snapshot?.id ?? null) !== (props.snapshotId ?? null))
      throw new Error("快照已变化，请刷新列表。");
    data.value = result;
    emit("loaded", result.snapshot ? {...result.snapshot, revision: result.revision} : null);
  } catch (failure) {
    if (current === sequence) error.value = failure.message;
  } finally {
    if (current === sequence) busy.value = false;
  }
}
watch(() => [props.documentId, props.snapshotId], load, { immediate: true });
onUnmounted(() => sequence++);
const items=key=>data.value?.snapshot?.layers?.[key]?.result?.items||[]
const rows=computed(()=>{
  const labels=new Map()
  for(const item of items('ner'))labels.set(item.label,(labels.get(item.label)||0)+item.spans.length)
  return [...labels].sort((a,b)=>b[1]-a[1])
})
const cloud=computed(()=>items('keywords').slice().sort((a,b)=>b.spans.length-a.spans.length).slice(0,30))
</script>
<template>
  <section>
    <Skeleton layout="chart" v-if="busy"/>
    <p v-else-if="error" role="alert">
      {{ error }} <button class="text-action" @click="load">重试</button>
    </p>
    <template v-else-if="data?.snapshot"
      ><div class="portrait">
      <div class="cloud" v-if="cloud.length">
        <span v-for="(word,i) in cloud" :key="word.itemId" :title="word.spans.length+' 次'" :style="{fontSize:13+20*Math.sqrt(word.spans.length/cloud[0].spans.length)+'px',animationDelay:i*36+'ms',color:['#328c95','#4976ca','#b36436','#8470c5'][i%4]}">{{word.itemText}}</span>
      </div>
      <Distribution v-if="rows.length" :rows="rows"/>
      <p v-if="!cloud.length&&!rows.length">暂无关键词和命名实体</p>
    </div></template
    >
    <p v-else class="muted">保存标注快照后，这里会呈现该文本的统计图表</p>
    <section v-if="data?.revision" class="preview-sheet">
      <h3>文本预览</h3>
      <AnnotationCanvas :text="data.revision.textBody" :items="items('ner').map(item=>({...item,task:'ner'}))" :preferences="{fontSize:16,lineHeight:2.35}"/>
    </section>
  </section>
</template>

<style scoped>
.preview-sheet{margin-top:20px;padding:clamp(16px,3vw,28px);border:1px solid var(--line);border-radius:18px;background:var(--raised);box-shadow:0 4px 18px #20396609}
.preview-sheet h3{margin:0 0 16px;font-size:16px;font-weight:650}
.portrait{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,308px),1fr));gap:12px;align-items:center}
.cloud{display:flex;justify-content:center;align-items:center;flex-wrap:wrap;gap:5px 14px;padding:18px}
.cloud span{font-weight:650;overflow-wrap:anywhere;transition:transform .2s}
.cloud span:hover{transform:scale(1.09)}
@media(prefers-reduced-motion:no-preference){.cloud span{animation:bloom .45s backwards}}
@keyframes bloom{from{opacity:0;transform:translateY(6px) scale(.86)}}
</style>