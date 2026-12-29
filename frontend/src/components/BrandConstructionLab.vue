<script setup>
import {onMounted,onBeforeUnmount,ref} from "vue";
import artwork from "../assets/smark-particles.png";

// The image is the permanent first frame; never make its presence depend on canvas or motion.
const canvas=ref(null), mark=ref(null), stage=ref(null), paused=ref(false), canAnimate=ref(false);
const pointer={x:-1000,y:-1000}, size=480;
const particles=[];
let alive=false, seen=true, inView, motion, media, dimensions, context, frame=0, last=0, elapsed=0;
function sample(){
  if(!alive || !context || !mark.value?.naturalWidth || particles.length) return;
  try{
    const source=document.createElement("canvas");source.width=source.height=size;
    const pixels=source.getContext("2d",{willReadFrequently:true});if(!pixels)return;
    pixels.drawImage(mark.value,0,0,size,size);
    const data=pixels.getImageData(0,0,size,size).data;
    for(let y=2;y<size;y+=3)for(let x=(y%7)+1;x<size;x+=3){
      const i=(y*size+x)*4;if(data[i+3]<40 || data[i+2]-data[i]<38 || data[i+2]<110)continue;
      const n=((x*73856093)^(y*19349663))>>>0;
      particles.push({x,y,p:(n%628)/100,v:.7+(n%13)*.08,a:.7+(n%5)*.19});
    }
    canAnimate.value=particles.length>0;sync();
  }catch{canAnimate.value=false;}
}
function render(){
  if(!context)return;
  const s=canvas.value.width/size;
  context.setTransform(s,0,0,s,0,0);context.clearRect(0,0,size,size);
  for(const grain of particles){
    const t=elapsed*grain.v+grain.p,wave=Math.sin(elapsed*2.15-grain.x*.018+grain.y*.009);
    const x=grain.x+(4+grain.a*4)*(.65*Math.cos(t)+wave),y=grain.y+7*(.65*Math.sin(t*.83+grain.p)-.55*wave);
    const dx=x-pointer.x,dy=y-pointer.y,push=Math.max(0,1-(dx*dx+dy*dy)/3600)**2;
    const lit=Math.pow(Math.max(0,Math.cos(t*1.7)),5);
    context.globalAlpha=.46+.34*lit+.18*push;
    context.fillStyle=lit>.42||grain.a>1.3?"#77c8ff":"#264cff";
    const r=grain.a*(1+lit*.55);
    context.fillRect(x+dx*push*.95,y+dy*push*.95,r,r);
  }
  context.globalAlpha=1;
}
function moving(){return alive && seen && !document.hidden && canAnimate.value && !paused.value && !media?.matches && document.documentElement.dataset.motion!=="reduced";}
function animate(now){
  frame=0;if(!moving())return;
  if(!last||now-last>=32){elapsed+=last?Math.min((now-last)/1000,.08):0;last=now;render();}
  frame=requestAnimationFrame(animate);
}
function sync(){
  if(!alive)return;
  if(!moving()){cancelAnimationFrame(frame);frame=0;last=0;}
  else if(!frame)frame=requestAnimationFrame(animate);
}
function resize(){
  if(!canvas.value || !stage.value)return;
  const px=Math.round(Math.min(1100,Math.max(1,stage.value.clientWidth*Math.min(devicePixelRatio||1,1.65))));
  if(px!==canvas.value.width){canvas.value.width=canvas.value.height=px;render();}
}
function move(e){
  const r=canvas.value?.getBoundingClientRect();if(!r?.width || !r.height)return;
  pointer.x=(e.clientX-r.left)*size/r.width;pointer.y=(e.clientY-r.top)*size/r.height;
}
function restored(){context=canvas.value?.getContext("2d");if(context){resize();sample();canAnimate.value=particles.length>0;render();sync();}}
function lost(e){e.preventDefault();canAnimate.value=false;sync();}
onMounted(()=>{
  alive=true;media=matchMedia("(prefers-reduced-motion: reduce)");
  context=canvas.value.getContext("2d");
  if("IntersectionObserver" in window){
    inView=new IntersectionObserver(([entry])=>{seen=entry.isIntersecting;sync();});inView.observe(stage.value);
  }
  if("ResizeObserver" in window){dimensions=new ResizeObserver(resize);dimensions.observe(stage.value);}
  motion=new MutationObserver(sync);motion.observe(document.documentElement,{attributes:true,attributeFilter:["data-motion"]});
  media.addEventListener("change",sync);document.addEventListener("visibilitychange",sync);
  resize();sample();sync();
});
onBeforeUnmount(()=>{
  alive=false;cancelAnimationFrame(frame);inView?.disconnect();motion?.disconnect();dimensions?.disconnect();
  media?.removeEventListener("change",sync);document.removeEventListener("visibilitychange",sync);
});
</script>
<template>
  <div ref="stage" class="particle-mark" @pointermove="move" @pointerleave="pointer.x=pointer.y=-1000">
    <img ref="mark" :src="artwork" width="600" height="600" decoding="async" alt="Smark 粒子标识" @load="sample">
    <canvas ref="canvas" width="480" height="480" aria-hidden="true" @contextlost="lost" @contextrestored="restored"/>
    <button v-if="canAnimate" type="button" class="motion-control" @click="paused=!paused;sync()" :aria-label="paused?'播放粒子动效':'暂停粒子动效'">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path :d="paused?'M4 2L14 8L4 14Z':'M3 2H6V14H3ZM10 2H13V14H10Z'"/></svg>
    </button>
  </div>
</template>
<style scoped>
.particle-mark{position:relative;min-width:0;width:100%;aspect-ratio:1.3;overflow:hidden;border-radius:var(--radius-card,20px);isolation:isolate;background:#fff}
.particle-mark img,.particle-mark canvas{position:absolute;top:50%;left:0;width:100%;height:auto;aspect-ratio:1;transform:translateY(-50%);pointer-events:none}
.motion-control{position:absolute;right:8px;bottom:8px;display:grid;place-items:center;border:1px solid var(--line);border-radius:50%;width:36px;height:36px;color:var(--text-2);background:var(--bg-muted)}
.motion-control:hover{color:var(--accent);background:var(--accent-soft)}
html[data-motion=reduced] .motion-control{display:none}
@media(prefers-reduced-motion:reduce){.motion-control{display:none}}
</style>
