<script setup>
import {computed,ref,watch} from 'vue'
const props=defineProps({words:{type:Array,default:()=>[]}})
const active=ref(null)
watch(()=>props.words,()=>{active.value=null})
// The contour is only a placement mask. No word is repeated to fill space.
const contour='M54 555 Q120 440 78 317 Q70 291 32 254 Q17 242 37 210 Q20 172 52 144 C109 48 250 27 319 110 C358 153 362 203 404 271 Q461 361 419 554 Q232 570 54 555 Z'
const layout=computed(()=>{
  const ctx=document.createElement('canvas').getContext('2d')
  const mask=new Path2D(contour)
  const occupied=[]
  const results=[]
  const palette=['#23688a','#287e7b','#c26326','#484996','#986224','#71469a']
  // Place high frequency words near the centre, leaving smaller words to define the beak and neck.
  const points=[]
  for(let y=54;y<562;y+=5)for(let x=22;x<444;x+=6)
    if(ctx.isPointInPath(mask,x,y)) points.push([x,y])
  points.sort(([x,y],[a,b])=>Math.hypot(x-232,y-326)-Math.hypot(a-232,b-326))
  // Distribute smaller words around the perimeter before packing the centre.
  const edge=document.createElementNS('http://www.w3.org/2000/svg','path')
  edge.setAttribute('d',contour)
  const words=props.words.slice(0,220)
  const rim=Math.min(44,Math.floor(words.length*.38))
  const length=edge.getTotalLength()
  const ordered=[...words.slice(words.length-rim),...words.slice(0,words.length-rim)]
  for(const [index,word] of ordered.entries()){
    const anchor=index<rim?edge.getPointAtLength(index*length/rim):null
    const candidates=anchor?points.slice().sort(([x,y],[a,b])=>(x-anchor.x)**2+(y-anchor.y)**2-(a-anchor.x)**2-(b-anchor.y)**2):points
    const size=Math.round(13+32*Math.sqrt(word.count/props.words[0].count))
    ctx.font='650 '+size+'px system-ui'
    const w=ctx.measureText(word.itemText).width+3,h=size*1.1+2
    if(w>300)continue
    const point=candidates.find(([x,y])=>{
      const l=x-w/2,r=x+w/2,t=y-h/2,b=y+h/2
      return !occupied.some(([x1,y1,x2,y2])=>l<x2&&r>x1&&t<y2&&b>y1)
        && [l,x,r].every(u=>ctx.isPointInPath(mask,u,t)&&ctx.isPointInPath(mask,u,b))
    })
    if(!point)continue
    const [x,y]=point
    occupied.push([x-w/2,y-h/2,x+w/2,y+h/2])
    results.push({...word,x,y,size,color:palette[results.length%palette.length]})
  }
  return results
})
</script>
<template>
  <p v-if="!words.length" class="muted">暂无保存的关键词</p>
  <figure v-else>
    <svg viewBox="0 0 460 570" role="group" aria-label="奶娃侧影关键词云">
      <text v-for="(word,i) in layout" :key="word.itemText" :x="word.x" :y="word.y" :fill="word.color"
        :font-size="word.size" text-anchor="middle" dominant-baseline="central" tabindex="0"
        :style="{animationDelay:i*7+'ms'}" @focus="active=word" @pointerenter="active=word" @click="active=word">
        {{word.itemText}}<title>{{word.itemText}} · {{word.count}} 次</title>
      </text>
    </svg>
    <figcaption>{{(active||words[0]).itemText}} · {{(active||words[0]).count}} 次</figcaption>
    <details><summary>频次明细 · 前 {{words.length}} 项</summary>
      <ol><li v-for="word in words" :key="word.itemText">{{word.itemText}} · {{word.count}} 次</li></ol>
    </details>
  </figure>
</template>
<style scoped>
figure{margin:0;text-align:center}
svg{width:min(100%,440px);max-height:460px}
text{font-family:system-ui;font-weight:650;cursor:pointer;transform-box:fill-box;transform-origin:center;transition:transform .15s}
:global([data-theme=dark]) text{filter:brightness(1.8)}
text:hover,text:focus{transform:scale(1.12);stroke:white;stroke-width:3;paint-order:stroke}
@media(prefers-reduced-motion:no-preference){
  html:not([data-motion=reduced]) text{animation:sprout .45s backwards}
}
@keyframes sprout{from{opacity:0;transform:scale(.65)}}
figcaption{font-weight:650;overflow-wrap:anywhere}
details{color:var(--text-2);font-size:13px;margin-top:8px}
ol{max-height:180px;overflow:auto;text-align:left;columns:2;overflow-wrap:anywhere}
</style>
