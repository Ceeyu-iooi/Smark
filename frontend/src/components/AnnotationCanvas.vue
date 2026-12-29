<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { entityNames, taskNames, labelNames } from "../api.js";
import AnnotationTip from "./AnnotationTip.vue";
import { hitCharacter } from "../selectionRange.js";
import { buildSegments } from "../annotationPresentation.js";
function endingEntity(segment) {
  return segment.matches.find(item => item.task === 'ner' && item.spans.some(span => span.end === segment.end));
}
function entityClass(segment) {
  const entity = endingEntity(segment) || segment.matches.find(item => item.task === 'ner');
  return entity ? 'tag-'+entity.label : '';
}
function entityTag(segment) {
  const entity = endingEntity(segment);
  return entity ? entityNames[entity.label] || entity.label : undefined;
}
const props = defineProps({
  text: { type: String, default: "" },
  items: { type: Array, default: () => [] },
  task:String, selectable: Boolean, editable:Boolean,
  pointMode: Boolean,
  picked: Object,
  focusedItem: String,
  focusRange: Object,
  preferences: Object,
  revealKey: String,
  breaks: { type: Array, default: () => [] },
  uncertaintyRanges:{type:Array,default:()=>[]},
  reviewScope:Boolean,
});
const emit = defineEmits(["add","relabel","select", "focus", "point","reviewPoint"]);
const canvas = ref(null),
  tip = ref(null);
const segments = computed(() => buildSegments(props.text, props.items, props.breaks,
  [props.focusRange, props.picked,...props.uncertaintyRanges].filter(Boolean).flatMap(r => [r.start, r.end])));
const uncertainSegment=segment=>props.uncertaintyRanges.some(r=>r.start<segment.end&&segment.start<r.end);
function reviewAt(target) {
  const span=target.closest?.("[data-start]");
  if(!span)return;
  const offset=Number(span.dataset.start);
  return props.uncertaintyRanges.find(r=>r.start<=offset && offset<r.end);
}
const windowSelection=()=>!window.getSelection()?.isCollapsed;
let reviewPinFrame = 0;
function pinAnnotation(segment,event) {
  if (windowSelection() || uncertainSegment(segment)) return;
  if (!segment.matches.some(item => item.reviewOnly)) {
    tip.value?.show(segment,event,true);
    return;
  }
  // Focusing a wrapped inline mark can make the narrow viewport scroll on
  // the following frame. The tip dismisses on scroll by design; pin after
  // this activation-induced scroll instead of cancelling that behavior.
  const {currentTarget,clientY} = event;
  cancelAnimationFrame(reviewPinFrame);
  reviewPinFrame = requestAnimationFrame(() => {
    if (!currentTarget.isConnected || !segment.matches.every(item => props.items.some(i => i.itemId === item.itemId && i.reviewOnly))) return;
    tip.value?.show(segment,{currentTarget,clientY},true);
  });
}
function selectText() {
  if (!props.selectable) return;
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (
    !canvas.value.contains(range.startContainer) ||
    !canvas.value.contains(range.endContainer)
  )
    return;
  const prefix = range.cloneRange();
  prefix.selectNodeContents(canvas.value);
  prefix.setEnd(range.startContainer, range.startOffset);
  // Reject selections splitting a surrogate pair before computing code point offsets.
  const text = range.toString();
  if (!text.trim() || !text.isWellFormed()) return;
  const start = Array.from(prefix.toString()).length;
  const end = start + Array.from(text).length;
  if (props.picked?.start === start && props.picked?.end === end) return;
  // Never overlay the sentence editor with a second, character-level menu.
  if (props.uncertaintyRanges.some(r=>r.start<=start && end<=r.end)) return;
  if (!props.task || props.items.some(i=>i.spans.some(s=>s.start<end && start<s.end))) return;
  tip.value?.create({start,end,text,task:props.task},range.getBoundingClientRect());
}
let down = null;
function startGesture(event) {
  if ((!props.selectable && !props.uncertaintyRanges.length) || event.button !== 0 || !event.isPrimary) return;
  const issue=reviewAt(event.target);
  down = { x: event.clientX, y: event.clientY, id: event.pointerId, issue };
  if(issue)tip.value?.hide();
  // A rapid second click must not trigger the browser's word selection.
  if (props.pointMode) window.getSelection()?.removeAllRanges();
}
function finishGesture(event) {
  if (!down || event.pointerId !== down.id) return;
  const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
  const issue=down.issue;
  down = null;
  // A drag inside one review mark targets its sentence, even when the
  // browser selected just one glyph. Crossing its boundary stays a normal selection.
  if (issue && props.editable && (moved >= 5 || windowSelection()) && canvas.value.contains(event.target)) {
    if(reviewAt(event.target)===issue){
      window.getSelection()?.removeAllRanges();
      emit("reviewPoint",issue);
      return;
    }
  }
  if (!props.selectable) return;
  if (props.pointMode && moved < 5 && canvas.value.contains(event.target)) {
    const index = hitCharacter(canvas.value, event);
    window.getSelection()?.removeAllRanges();
    if (index != null) emit("point", index);
  } else selectText();
}
function cancelGesture() { down = null; }
// Native line boxes include the reading gutter. Paint only selected glyph lines.
const marks=ref([])
let frame
function paintSelection(){
  cancelAnimationFrame(frame)
  frame=requestAnimationFrame(()=>{
    const el=canvas.value,selection=window.getSelection()
    marks.value=[]
    if(!el||!selection?.rangeCount||selection.isCollapsed)return
    const range=selection.getRangeAt(0)
    if(!range.intersectsNode(el))return
    const box=el.getBoundingClientRect(),height=parseFloat(getComputedStyle(el).fontSize)*1.09
    const result=[]
    for(const rect of range.getClientRects()){
      if(!rect.width||rect.left<box.left-1||rect.right>box.right+1||rect.top<box.top-1||rect.bottom>box.bottom+1)continue
      const top=rect.top-box.top+(rect.height-height)/2
      const last=result.at(-1)
      if(last&&Math.abs(last.top-top)<3&&rect.left<=last.right+2){
        last.right=Math.max(last.right,rect.right)
      }else result.push({top,left:rect.left-box.left,right:rect.right})
    }
    marks.value=result.map(r=>({top:r.top+'px',left:r.left+'px',width:r.right-box.left-r.left+'px',height:height+'px'}))
  })
}
function selectionChanged() {
  paintSelection()
  if (!down && !props.pointMode) selectText();
}
onMounted(() => {
  document.addEventListener("pointerup", finishGesture);
  document.addEventListener("pointercancel", cancelGesture);
  document.addEventListener("selectionchange", selectionChanged);
});
onUnmounted(() => {
  cancelAnimationFrame(frame);
  cancelAnimationFrame(reviewPinFrame);
  document.removeEventListener("pointerup", finishGesture);
  document.removeEventListener("pointercancel", cancelGesture);
  document.removeEventListener("selectionchange", selectionChanged);
});

</script>
<template>
  <div
    ref="canvas"
    class="annotation-canvas"
    :class="{ 'annotation-reveal': revealKey, 'review-scope':reviewScope }"
    :style="{
      fontFamily: preferences?.fontFamily,
      fontSize: `${preferences?.fontSize || 19}px`,
      lineHeight: items.some(i=>i.task==='ner') ? Math.max(2,preferences?.lineHeight || 2.1) : preferences?.lineHeight || 2.1,
    }"
    @pointerdown="startGesture"
    @keyup="selectText"
    @pointerleave="tip?.leave()"
    @wheel="tip?.hide()"
  >
    <span
      v-for="(segment, index) in segments"
      :key="`${revealKey}-${segment.start}`"
      :data-start="segment.start"
      :data-entity="entityTag(segment)"
      :class="[
        segment.classes, entityClass(segment),
        {
          'uncertain-review-mark': uncertainSegment(segment),
          'speech-review-mark': segment.matches.some(item => item.reviewOnly),
          'semantic-break': segment.breakBefore,
          'studio-picked': picked && segment.start >= picked.start && segment.end <= picked.end,
          'has-annotation': segment.matches.some(item => item.task !== 'paragraphs'),
          'token-end': segment.tokenEnd,
          'token-start': segment.tokenStart,
          'focused-text': (focusRange && segment.start >= focusRange.start && segment.end <= focusRange.end) || segment.matches.some(
            (item) => item.itemId === focusedItem,
          ),
        },
      ]"
      :style="{
        '--label-width': (entityTag(segment)?.length||0)*10+7+'px',
        '--reveal-delay': `${(index / Math.max(1, segments.length)) * Math.min(1600, segments.length * 18)}ms`,
      }"
      :tabindex="
        (segment.matches.length || uncertainSegment(segment)) && segment.firstCharacter !== false
          ? 0
          : undefined
      "
      :aria-label="
        segment.matches.length
          ? segment.matches
              .map(
                (item) =>
                  `${item.reviewOnly ? '待核对候选 ' : ''}${taskNames[item.task]} ${entityNames[item.label] || labelNames[item.label] || item.label || ''}`,
              )
              .join('；')
          : uncertainSegment(segment) ? '待核对原文' : undefined
      "
      @pointerenter="tip?.show(segment, $event)" @pointerleave="tip?.leave()" @pointerup="pinAnnotation(segment,$event)"
      @focus="tip?.show(segment, $event)"
      @blur="tip?.leave()"
      @click="
        uncertainSegment(segment) && !windowSelection() && emit('reviewPoint',{start:segment.start,end:segment.end});
        !pointMode && segment.matches.length &&
        emit(
          'focus',
          segment.matches.map((item) => item.itemId),
        )
      "
      @keydown.enter="
        uncertainSegment(segment) && emit('reviewPoint',{start:segment.start,end:segment.end});
        emit(
          'focus',
          segment.matches.map((item) => item.itemId),
        )
      "
      >{{ segment.text }}</span
    >
    <i v-for="(style,i) in marks" :key="i" :style="style" class="glyph-highlight" aria-hidden="true"></i>
  </div>
  <AnnotationTip ref="tip" @add="(range,label)=>emit('add',range,label)" :key="[revealKey,task,selectable].join()" :editable="editable" @relabel="(item,label)=>emit('relabel',item,label)"/>
</template>

<style scoped>
.annotation-canvas{position:relative}
.annotation-canvas.review-scope > span:not(.uncertain-review-mark) { background-color:transparent!important; color:inherit!important; box-shadow:none!important; text-decoration:none!important; }
.annotation-canvas .uncertain-review-mark { background:#f7d57775!important; box-shadow:inset 0 -2px #a66b12; cursor:text; }
.annotation-canvas .speech-review-mark { text-decoration:underline dashed currentColor; text-underline-offset:.22em; }
.glyph-highlight{position:absolute;pointer-events:none;user-select:none;background:#21adae33;border-radius:2px}
@media(forced-colors:none){.annotation-canvas::selection,.annotation-canvas span[data-start]::selection{background:transparent!important;color:inherit}}
</style>