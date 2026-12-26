<script setup>
import {onMounted,onBeforeUnmount,ref} from "vue";
import artwork from "../assets/smark-particles.png";

const canvas=ref(), mark=ref();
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
  for(let i=0;i<50000&&particles.length<1800;i++){
    const x=Math.floor(Math.random()*600),y=Math.floor(Math.random()*600);
    const offset=(y*600+x)*4;
    if(data[offset+2]-data[offset]<38||data[offset+2]<122)continue;
    particles.push({x,y,phase:Math.random()*6.28,speed:.48+Math.random()*.75,
      size:.45+Math.random()*1.25,drift:(x<300?-1:1)*(5+Math.random()*43)});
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
    const wave=(1-Math.cos(t))*.5;
    const x=grain.x+grain.drift*wave,y=grain.y-grain.drift*wave*.45+Math.sin(t*2)*6;
    const dx=x-pointer.x,dy=y-pointer.y;
    const push=Math.max(0,1-(dx*dx+dy*dy)/5400)**2;
    context.globalAlpha=.28+.6*(1-wave);
    context.fillStyle=grain.size>1.35?"#75caff":"#214aff";
    context.fillRect(x+dx*push,y+dy*push,grain.size,grain.size);
  }
}
function sync(){
  cancelAnimationFrame(frame);
  context?.clearRect(0,0,600,600);
  if(visible && context && particles.length && !document.hidden && !reduced.matches &&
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
  </div>
</template>
<style scoped>
.particle-mark{position:relative;aspect-ratio:1.3;overflow:hidden;border-radius:20px;isolation:isolate}
.particle-mark img,.particle-mark canvas{position:absolute;top:50%;left:0;width:100%;height:auto;transform:translateY(-50%);pointer-events:none}
</style>
