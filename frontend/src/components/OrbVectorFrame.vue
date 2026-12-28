<script setup>
import {computed, useId} from "vue";
import {facePose, ringAngle, trailColors} from "../orbSpecimen.js";
const props=defineProps({clock:{type:Object,required:true}, mode:{type:Object,required:true},tick:Number});
const id=useId(), pearl="pearl-"+id;
const frame=computed(()=>{
  void props.tick;
  const split=props.mode.id==="layers", pose=facePose(props.clock.time), dots=[],paths=[];
  const bodyScale=split?.78:1;
  for(let i=0;i<3;i++){
    const r=(60+i*5)*(split?1.14:1), tilt=[.58,-.7,.92][i], rot=[.25,-.49,.8][i], off=split?(i-1)*18:0;
    function point(a){
      const x=Math.cos(a)*r,y=Math.sin(a)*r*Math.cos(tilt);
      return {x:100+x*Math.cos(rot)-y*Math.sin(rot),y:100+off+x*Math.sin(rot)+y*Math.cos(rot),z:Math.sin(a)*Math.sin(tilt)};
    }
    const pts=Array.from({length:65},(_,k)=>point(k*Math.PI/32));
    paths.push({d:pts.map(({x,y},j)=>(j?"L":"M")+x.toFixed(1)+" "+y.toFixed(1)).join(" ")+"Z",c:trailColors[i]});
    for(let k=0;k<9;k++){dots.push({...point(ringAngle(i,k,props.clock.rings[i])),id:i*9+k,r:1.1+k*.24,c:trailColors[i],a:.38+k*.073});}
  }
  return {split,paths,back:dots.filter(x=>x.z<0),front:dots.filter(x=>x.z>=0),bodyScale,pose};
});
</script>
<template>
  <svg aria-hidden="true" class="orb-vector" viewBox="0 0 200 200">
    <defs><radialGradient :id="pearl" cx=".28" cy=".18" r=".94"><stop stop-color="#f5f3ff"/><stop offset=".43" stop-color="#c2c2fb"/><stop offset=".8" stop-color="#9290e1"/><stop offset="1" stop-color="#c9a4ed"/></radialGradient></defs>
    <g v-if="frame.split" fill="none" stroke-width=".85" opacity=".65"><path v-for="(p,i) in frame.paths" :key="i" :d="p.d" :stroke="p.c"/></g>
    <circle v-for="p in frame.back" :key="p.id" :cx="p.x" :cy="p.y" :r="p.r" :fill="p.c" :opacity="p.a"/>
    <g :transform="'translate(100 '+(100+frame.pose.breath*2.2)+') scale('+frame.bodyScale+')'"><circle r="47" :fill="'url(#'+pearl+')'"/>
      <g :transform="'translate('+(-frame.pose.glance*3.2)+' 0) scale(1 '+frame.pose.blink+')'" fill="#fff"><rect x="-14" y="-6" width="6" height="14" rx="3"/><rect x="8" y="-6" width="6" height="14" rx="3"/></g>
    </g>
    <circle v-for="p in frame.front" :key="p.id" :cx="p.x" :cy="p.y" :r="p.r" :fill="p.c" :opacity="p.a"/>
  </svg>
</template>
<style scoped>.orb-vector{width:100%;height:100%;max-width:100%;position:absolute;inset:0;pointer-events:none}</style>
