<script setup>
import {computed, onBeforeUnmount, onMounted, ref, watch, nextTick} from "vue";
import OrbFace from "./OrbFace.vue";
import OrbVectorFrame from "./OrbVectorFrame.vue";
import {advanceOrb, orbModes} from "../orbSpecimen.js";

const stage=ref(null), canvas=ref(null), threeReady=ref(false), tick=ref(0);
const mode=ref(orbModes[0]), speed=ref(1), userPaused=ref(false);
const reduced=ref(false), visible=ref(false), pageVisible=ref(true);
const moving=computed(()=>visible.value && pageVisible.value && !reduced.value && !userPaused.value);
const exploded=computed(()=>mode.value.id==="layers");
const face=ref(null), material=ref("classic");
const pose=computed(()=>mode.value.id==="working"?"busy":"idle");
function syncFacePlayback(){
  if(!face.value)return;
  for(const anim of face.value.getAnimations?.({subtree:true}) || []){
    anim.playbackRate=speed.value;
    if(moving.value)anim.play();else anim.pause();
  }
}
const clock={time:0,rings:[0,0,0]};
const fmt=n=>Number(n.toFixed(2));
const period=i=>fmt(mode.value.periods[i]/speed.value)+" 秒";
let scene, alive=false, loading=false, failed=false, raf=0, previous=0, lastVector=0;
let media, motionObserver, inView, dimensions;

function release(releaseContext=false){
  const old=scene;scene=null;threeReady.value=false;
  old?.dispose(releaseContext);
}
function render(){
  if(scene){
    try{scene.draw(clock,mode.value);return;}
    catch{failed=true;release();}
  }
  tick.value++;
}
function draw(now){
  raf=0;if(!alive || !moving.value || !exploded.value)return;
  // SVG fallback has the same phase, controls and visible pose as the GPU version.
  if(scene || !lastVector || now-lastVector>=30){
    if(previous)advanceOrb(clock,Math.min((now-previous)/1000,.08)*speed.value,mode.value);
    previous=now;lastVector=now;render();
  }
  raf=requestAnimationFrame(draw);
}
function refresh(){
  if(!alive)return;
  if(!moving.value || !exploded.value){cancelAnimationFrame(raf);raf=0;previous=0;lastVector=0;}
  nextTick(syncFacePlayback);
  // Keep an initialized diagnostic surface across tab switches, without rendering hidden frames.
  if(!exploded.value)return;
  if(!visible.value || !pageVisible.value)return;
  if(!scene && !failed && !loading && !reduced.value)void loadScene();
  render();
  if(moving.value && !raf)raf=requestAnimationFrame(draw);
}
async function loadScene(){
  loading=true;
  try{
    const {createOrbScene}=await import("../orbScene.js");
    if(!alive || !canvas.value || !exploded.value || !visible.value || !pageVisible.value || reduced.value)return;
    const gl=canvas.value.getContext("webgl2",{alpha:true,antialias:true,powerPreference:"low-power"});
    if(!gl || gl.isContextLost()){failed=true;return;}
    const candidate=createOrbScene(canvas.value,gl);
    scene=candidate; resize();
    if(scene){scene.draw(clock,mode.value);threeReady.value=true;}
  }catch{failed=true;release();}
  finally{loading=false;}
}
function resize(){
  if(!scene || !stage.value || !stage.value.clientWidth || !stage.value.clientHeight)return;
  try{scene.resize(stage.value.clientWidth,stage.value.clientHeight);render();}
  catch{failed=true;release();}
}
function contextLost(event){event.preventDefault();if(!alive || event.target!==canvas.value)return;failed=true;release();refresh();}
function contextRestored(event){if(alive && event.target===canvas.value){failed=false;refresh();}}
function syncMotion(){material.value=document.documentElement.dataset.material || "classic";reduced.value=media.matches || document.documentElement.dataset.motion==="reduced";}
function syncPage(){pageVisible.value=!document.hidden;}
onMounted(()=>{
  alive=true;media=matchMedia("(prefers-reduced-motion: reduce)");syncMotion();syncPage();
  media.addEventListener("change",syncMotion);document.addEventListener("visibilitychange",syncPage);
  motionObserver=new MutationObserver(syncMotion);motionObserver.observe(document.documentElement,{attributes:true,attributeFilter:["data-motion","data-material"]});
  if("IntersectionObserver" in window){inView=new IntersectionObserver(([entry])=>{visible.value=entry.isIntersecting;});inView.observe(stage.value);}
  else visible.value=true;
  if("ResizeObserver" in window){dimensions=new ResizeObserver(resize);dimensions.observe(stage.value);}
});
watch([visible,pageVisible,reduced,userPaused,mode,speed,material],refresh,{flush:"post"});
onBeforeUnmount(()=>{
  alive=false;cancelAnimationFrame(raf);
  inView?.disconnect();dimensions?.disconnect();motionObserver?.disconnect();
  media?.removeEventListener("change",syncMotion);document.removeEventListener("visibilitychange",syncPage);
  release(true);
});
</script>
<template>
  <div class="orb-workbench"><section class="orb-specimen" aria-label="灵动球动效实验室">
    <header class="orb-specimen-head">
      <div><small>动效实验室</small><h3>灵动球</h3></div>
      <span class="orb-specimen-state"><i aria-hidden="true"></i>{{ reduced ? '静态预览' : userPaused ? '已暂停' : mode.label }}</span>
    </header>
    <div ref="stage" class="orb-stage" :data-renderer="!exploded ? 'workspace' : threeReady ? 'webgl' : 'svg'" :data-mode="mode.id">
      <div v-if="!exploded" class="orb-live-plate">
        <div ref="face" class="orb-live-face" :class="{working:pose==='busy'}">
          <OrbFace :state="pose" :paused="!moving" :rate="speed"/>
        </div>
      </div>
      <canvas ref="canvas" v-show="exploded && threeReady" @webglcontextlost="contextLost" @webglcontextrestored="contextRestored" aria-hidden="true"></canvas>
      <OrbVectorFrame v-if="exploded && !threeReady" :clock="clock" :mode="mode" :tick="tick" />
      <span class="orb-stage-index" aria-hidden="true">{{ exploded ? '3 轨 · 27 粒' : '工作台原件' }}</span>
      <span class="orb-stage-engine">{{ exploded ? (threeReady ? 'Three.js' : 'SVG') : (material==='neo' ? '奶豆' : '灵动球') }}</span>
    </div>
    <div class="orb-modes" role="group" aria-label="灵动球形态">
      <button v-for="item in orbModes" :key="item.id" type="button" :aria-pressed="mode.id===item.id" @click="mode=item">{{item.label}}</button>
    </div>
    <div class="orb-transport">
      <label><span>速度</span><input v-model.number="speed" type="range" min="0.5" max="2" step=".25" :aria-valuetext="fmt(speed)+' 倍'" aria-label="灵动球演示速度" :disabled="reduced"><output>{{fmt(speed)}}×</output></label>
      <button type="button" class="orb-play" :disabled="reduced" :aria-label="userPaused ? '继续灵动球动画' : '暂停灵动球动画'" @click="userPaused=!userPaused">
        <svg aria-hidden="true" viewBox="0 0 16 16"><path v-if="userPaused" d="M5 3l8 5-8 5z" fill="currentColor"/><path v-else d="M5 3v10M11 3v10" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>
      </button>
    </div>
    <dl v-if="exploded || material!=='neo'" class="orb-readout"><div><dt>外轨周期</dt><dd>{{period(2)}}</dd></div><div><dt>中轨 · 逆向</dt><dd>{{period(1)}}</dd></div><div><dt>每轨粒子</dt><dd>9 <small>枚</small></dd></div></dl>
    <dl v-else class="orb-readout"><div><dt>主题</dt><dd>新粗野主义</dd></div><div><dt>表情</dt><dd>{{ pose==='busy'?'专注':'待机' }}</dd></div><div><dt>空间流光</dt><dd>3 <small>轨</small></dd></div></dl>
  </section></div>
</template>

<style scoped>
.orb-specimen{min-width:0;padding:clamp(16px,3vw,26px);color:var(--text);background:var(--raised);border:1px solid var(--line);border-radius:var(--r-lg,14px);box-shadow:var(--shadow-sm);display:grid;gap:16px}
.orb-specimen-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.orb-specimen-head small,.orb-stage-index,.orb-stage-engine{font:500 10px/1.4 ui-monospace,monospace;letter-spacing:.08em}
.orb-specimen-head small{text-transform:uppercase;color:var(--text-2)}
.orb-specimen h3{margin:3px 0 0;color:var(--text);font-size:clamp(20px,3vw,25px);font-weight:650;letter-spacing:-.04em}
.orb-specimen-state{display:flex;align-items:center;gap:7px;color:var(--text-2);font-size:12px}
.orb-specimen-state i{width:7px;height:7px;background:var(--accent);border-radius:50%;box-shadow:0 0 0 3px var(--accent-soft)}
.orb-stage{isolation:isolate;position:relative;display:grid;place-items:center;min-height:194px;height:clamp(194px,25vw,268px);overflow:hidden;border:1px solid var(--line);border-radius:var(--r-md,8px);background:radial-gradient(ellipse at 50% 51%,#a39bea54,transparent 48%),radial-gradient(circle,color-mix(in srgb,var(--text-2) 16%,transparent) .7px,transparent .9px) 50% 50%/15px 15px,var(--bg-subtle)}
.orb-live-plate{display:grid;place-items:center;position:absolute;inset:0}.orb-live-face{position:relative;display:grid;place-items:center;width:52px;height:52px;transform:scale(2.65);isolation:isolate}.orb-stage>canvas{position:absolute;width:100%;height:100%;inset:0;pointer-events:none}
.orb-stage-index,.orb-stage-engine{z-index:1;position:absolute;bottom:10px;color:var(--text-2);pointer-events:none}
.orb-stage-index{left:12px}.orb-stage-engine{right:12px}
.orb-modes{display:flex;border-radius:var(--r-md,8px);padding:3px;gap:3px;background:var(--bg-muted)}
.orb-modes button,.orb-play{font:inherit;border:0;color:var(--text-2);cursor:pointer}
.orb-modes button{flex:1 1 0;min-width:0;min-height:35px;padding:4px;border-radius:var(--r,5px);background:transparent;font-size:13px}
.orb-modes button:hover:not([aria-pressed=true]){background:var(--bg-hover);color:var(--text)}
.orb-modes button[aria-pressed=true]{background:var(--ink-action);color:var(--on-ink)}
.orb-specimen :is(button,input):focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.orb-transport,.orb-transport label{display:flex;align-items:center;gap:12px}
.orb-transport label{min-width:0;flex:1;font-size:13px}
.orb-transport input{min-width:24px;flex:1;width:100%;accent-color:var(--accent);cursor:pointer}
.orb-transport output{color:var(--text-2);min-width:4ch;text-align:right;font-variant-numeric:tabular-nums}
.orb-play{background:var(--bg-subtle);width:34px;height:34px;border:1px solid var(--line);border-radius:var(--r-md,8px);display:grid;place-items:center}.orb-play:hover:not(:disabled){background:var(--bg-hover)}
.orb-play svg{width:14px;height:14px}.orb-transport :disabled{opacity:.6;cursor:default}
.orb-readout{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:0;padding-top:12px;border-top:1px solid var(--line);gap:8px}
.orb-readout dt{font-size:11px;font-weight:500;color:var(--text-2)}.orb-readout dd{margin:2px 0 0;font:550 14px/1.4 ui-monospace,monospace}.orb-readout dd small{font:inherit}
.orb-workbench{container-type:inline-size}
@container(min-width:780px){
  .orb-specimen{grid-template-columns:minmax(0,1.65fr) minmax(260px,1fr);grid-template-rows:auto 1fr auto 1fr;align-items:center;column-gap:clamp(20px,3vw,42px);row-gap:14px}
  .orb-specimen-head{grid-column:1/-1;padding-bottom:4px}
  .orb-stage{grid-column:1;grid-row:2/5;height:clamp(212px,24vw,300px)}
  .orb-modes,.orb-transport,.orb-readout{grid-column:2}
  .orb-modes{align-self:end}.orb-readout{align-self:start;gap:4px;padding-top:13px}.orb-readout dt{font-size:12px}.orb-readout dd{margin:5px 0 0}
}
@media(forced-colors:active){.orb-stage{background:Canvas}.orb-modes button[aria-pressed=true]{border:2px solid Highlight}}
</style>
