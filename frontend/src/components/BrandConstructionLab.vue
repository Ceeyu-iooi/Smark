<script setup>
import {onMounted,onBeforeUnmount,ref} from "vue";
import artwork from "../assets/smark-particles.png";

const canvas=ref(), mark=ref(), paused=ref(false);
const pointer={x:-1000,y:-1000};
const reduced=matchMedia("(prefers-reduced-motion: reduce)");
let observer, motion, frame, context, visible=false, last=0;
const particles=[];

// Sample blue grains in the supplied artwork. The two white eyes and the dark core stay still.
function sample(){
  const source=document.createElement("canvas");
  source.width=source.height=600;
  const pixels=source.getContext("2d");
  if(!pixels||!canvas.value)return;
  pixels.drawImage(mark.value,0,0,600,600);
  const data=pixels.getImageData(0,0,600,600).data;
  particles.length=0;
  for(let i=0;i<82000&&particles.length<4600;i++){
    const x=Math.floor(Math.random()*600),y=Math.floor(Math.random()*600);
    const offset=(y*600+x)*4;
    if(data[offset+2]-data[offset]<38||data[offset+2]<122)continue;
    particles.push({x,y,phase:Math.random()*6.28,speed:.86+Math.random()*.88,
      size:.68+Math.random()*1.32,drift:5+Math.random()*14});
  }
  sync();
}
function animate(now){
  frame=requestAnimationFrame(animate);
  if(now-last<32)return;
  last=now;
  context.clearRect(0,0,600,600);
  for(const grain of particles){
    const t=now*.001*grain.speed+grain.phase;
    const glint=Math.pow(Math.max(0,Math.cos(t*1.8)),6);
    const wave=Math.sin(now*.0026-grain.x*.018+grain.y*.009);
    const x=grain.x+grain.drift*(.65*Math.cos(t)+wave),y=grain.y+grain.drift*(.65*Math.sin(t*.83+grain.phase)-.55*wave);
    const dx=x-pointer.x,dy=y-pointer.y;
    const push=Math.max(0,1-(dx*dx+dy*dy)/5400)**2;
    context.globalAlpha=.44+.35*glint+.2*push;
    context.fillStyle=glint>.45||grain.size>1.65?"#75caff":"#214aff";
    const radius=grain.size*(1+glint*.5);
    context.fillRect(x+dx*push*.94,y+dy*push*.94,radius,radius);
  }
}
function sync(){
  cancelAnimationFrame(frame);
  context?.clearRect(0,0,600,600);
  if(!paused.value && visible && context && particles.length && !document.hidden && !reduced.matches &&
      document.documentElement.dataset.motion!=="reduced")frame=requestAnimationFrame(animate);
}
function move(event){
  const rect=canvas.value.getBoundingClientRect();
  pointer.x=(event.clientX-rect.left)*600/rect.width;
  pointer.y=(event.clientY-rect.top)*600/rect.height;
}
onMounted(()=>{
  context=canvas.value.getContext("2d");
  context?.scale(2,2);
  observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()});
  observer.observe(canvas.value);
  motion=new MutationObserver(sync);
  motion.observe(document.documentElement,{attributes:true,attributeFilter:["data-motion"]});
  reduced.addEventListener("change",sync);
  document.addEventListener("visibilitychange",sync);
});
onBeforeUnmount(()=>{
  visible=false;
  observer.disconnect();
  motion.disconnect();
  reduced.removeEventListener("change",sync);
  document.removeEventListener("visibilitychange",sync);
  cancelAnimationFrame(frame);
});
</script>
<template>
  <div class="particle-mark" @pointermove="move" @pointerleave="pointer.x=-1000">
    <img ref="mark" :src="artwork" alt="Smark 粒子标识" @load="sample">
    <canvas ref="canvas" width="1200" height="1200" aria-hidden="true"/>
    <button class="motion-control" @click="paused=!paused;sync()" :aria-label="paused?'播放粒子动效':'暂停粒子动效'">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path :d="paused?'M4 2L14 8L4 14Z':'M3 2H6V14H3ZM10 2H13V14H10Z'"/></svg>
    </button>
  </div>
</template>
<style scoped>
.particle-mark{position:relative;aspect-ratio:1.3;overflow:hidden;border-radius:20px;isolation:isolate}
.particle-mark img,.particle-mark canvas{position:absolute;top:50%;left:0;width:100%;height:auto;transform:translateY(-50%);pointer-events:none}
.motion-control{position:absolute;right:8px;bottom:8px;display:grid;place-items:center;border:0;border-radius:50%;width:36px;height:36px;color:var(--text-2);background:var(--bg-muted)}
.motion-control:hover{color:var(--accent);background:var(--accent-soft)}
:global(html[data-motion=reduced] .particle-mark .motion-control){display:none}
@media(prefers-reduced-motion:reduce){.motion-control{display:none}}
</style>
