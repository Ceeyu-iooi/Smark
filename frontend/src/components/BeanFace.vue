<script setup>
import {onMounted,onBeforeUnmount,ref,watch} from 'vue'
import * as T from 'three'
import bodyUrl from '../assets/bean.bin?url'

const props=defineProps({state:String,paused:Boolean,rate:{type:Number,default:1}})
const canvas=ref(), ready=ref(false)
const root=document.documentElement
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const stop=new AbortController()
const scene=new T.Scene(), camera=new T.PerspectiveCamera(36,1,.1,20)
camera.position.z=5.1
const bean=new T.Group()
scene.add(bean)
let renderer, context, frame, observer, sensor, inView=true, gaze=0, tilt=0, hover=false
let lookX=0, lookY=0, time=0, previous=0
const eyes=[], comets=[]
const yellow=new T.MeshStandardMaterial({color:0xffd64a,roughness:.52})
const ink=new T.MeshStandardMaterial({color:0x101909,roughness:.44})
const shine=new T.MeshBasicMaterial({color:0xffffff})
const sphere=new T.SphereGeometry(1,28,20)
function oval(parent,material,x,y,z,a,b,c){
  const mesh=new T.Mesh(sphere,material)
  mesh.position.set(x,y,z)
  mesh.scale.set(a,b,c)
  parent.add(mesh)
  return mesh
}
const mouth=oval(bean,new T.MeshBasicMaterial({color:0x99621c}),0,-.025,.953,.23,.016,.024)
function sculpt(buffer){
  // The supplied body mesh uses signed coordinates relative to its centre, then triangle indices.
  const count=new DataView(buffer).getUint32(0,true)
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(Float32Array.from(new Int16Array(buffer,4,count*3),v=>v/30000),3))
  geometry.setIndex(new T.BufferAttribute(new Uint16Array(buffer,4+count*6),1))
  geometry.computeVertexNormals()
  const body=new T.Mesh(geometry,yellow)
  body.rotation.y=.30
  bean.add(body)
  for(const side of [-1,1]){
    const eye=new T.Group()
    bean.add(eye)
    eye.position.set(side*.526,.27,side<0?.778:.758)
    eye.rotation.y=side*.56
    oval(eye,new T.MeshStandardMaterial({color:0xc8c874}),0,0,0,.152,.184,.083)
    const pupil=oval(eye,ink,0,0,.048,.117,.14,.069)
    oval(pupil,shine,-.31,.39,.86,.16,.14,.09)
    oval(pupil,shine,.32,-.24,.94,.1,.09,.05)
    eyes.push({eye,pupil})
  }
  const key=new T.DirectionalLight(0xfff5dc,2.75)
  key.position.set(-3,5,4)
  const rim=new T.DirectionalLight(0xfff1da,3)
  rim.position.set(1,3,-3)
  scene.add(key,rim,new T.HemisphereLight(0xffffff,0xffbb86,1.7))
  // Tilted trails have real depth. The opaque body occludes their far arcs.
  for(let i=0;i<3;i++){
    const orbit=new T.Group()
    orbit.rotation.set(1.21+i*.25,.17+i*.23,0,'ZXY')
    scene.add(orbit)
    const color=[0xffffff,0x89eeff,0xffed91][i]
    const trail=new T.Group()
    orbit.add(trail)
    const path=new T.CatmullRomCurve3(Array.from({length:32},(_,j)=>new T.Vector3(1.34*Math.cos(j*.088),1.34*Math.sin(j*.088),.06*Math.sin(j*.24))))
    const arc=new T.TubeGeometry(path,48,.014,6,false)
    const colors=[]
    for(let j=0;j<arc.attributes.position.count;j++)colors.push(1,1,1,1-Math.floor(j/7)/48)
    arc.setAttribute('color',new T.Float32BufferAttribute(colors,4))
    trail.add(new T.Mesh(arc,new T.MeshBasicMaterial({color,vertexColors:true,transparent:true,depthWrite:false})))
    for(const r of [.051,.084,.12])oval(trail,new T.MeshBasicMaterial({color,transparent:true,opacity:r<.06?1:.22,depthWrite:false}),1.34,0,0,r,r,r)
    comets.push({orbit,trail})
  }
}
function draw(ms){
  if(!renderer||!inView||document.hidden)return
  const still=reduced.matches||root.dataset.motion==='reduced'
  if(previous && !still && !props.paused)time+=Math.min((ms-previous)/1000,.08)*props.rate
  previous=ms
  const t=still?0:time
  gaze=still?0:gaze+(lookX-gaze)*.12
  tilt=still?0:tilt+(lookY-tilt)*.12
  const busy=props.state==='busy'
  const sad=['failed','partialFailure','interrupted'].includes(props.state)
  const happy=hover||props.state==='success'
  const beat=Math.sin(t*(busy?6:2.2))
  bean.position.y=.055*beat
  bean.rotation.set(-.055+tilt*.17,gaze*.32+beat*.07,sad?-.15:beat*.055)
  const blink=Math.pow(Math.max(0,Math.cos(1.64*t+2)),90)
  for(const {eye,pupil} of eyes){
    eye.scale.y=(1-blink*.95)*(sad?.78:hover?1.12:1)
    pupil.position.x=.026*gaze+.013*Math.sin(t*3.1)
    pupil.position.y=-.02*tilt+.008*Math.cos(t*2)
  }
  mouth.scale.y=sad?.021:busy?.055+.026*beat:happy?.034:.014
  mouth.scale.x=sad?.095:busy?.066:.23
  comets.forEach(({orbit,trail},i)=>{
    orbit.rotation.z=i*1.07+.3*Math.sin(t*.7+i)
    trail.rotation.z=i*2.4-t*(busy?3.3:1)*(1+i*.19)
  })
  renderer.render(scene,camera)
  ready.value=true
  if(!still && !props.paused)frame=requestAnimationFrame(draw)
}
function restart(){cancelAnimationFrame(frame);previous=0;draw(performance.now())}
function look(e){
  if(!inView||reduced.matches||root.dataset.motion==='reduced')return
  const rect=canvas.value.getBoundingClientRect()
  lookX=Math.tanh((e.clientX-rect.left-rect.width/2)/220)
  lookY=Math.tanh((e.clientY-rect.top-rect.height/2)/220)
  hover=Math.abs(lookX)<.24&&Math.abs(lookY)<.24
}
watch(()=>[props.state,props.paused,props.rate],restart)
onMounted(async()=>{
  const signal=stop.signal
  try{
    const response=await fetch(bodyUrl,{signal})
    if(!response.ok)throw new Error('HTTP '+response.status)
    const data=await response.arrayBuffer()
    if(signal.aborted||!canvas.value)return
    context=canvas.value.getContext('webgl2',{alpha:true,antialias:true})
    if(!context)return
    canvas.value.addEventListener('webglcontextlost',event=>{event.preventDefault();cancelAnimationFrame(frame);ready.value=false},{signal})
    renderer=new T.WebGLRenderer({canvas:canvas.value,context,alpha:true,antialias:true})
    const resolution=canvas.value.closest('.entry-face,.orb-live-face')?540:136
    renderer.setSize(resolution,resolution,false)
    sculpt(data)
    observer=new MutationObserver(restart)
    observer.observe(root,{attributes:true,attributeFilter:['data-motion']})
    sensor=new IntersectionObserver(([entry])=>{inView=entry.isIntersecting;restart()})
    sensor.observe(canvas.value)
    reduced.addEventListener('change',restart,{signal})
    document.addEventListener('visibilitychange',restart,{signal})
    document.addEventListener('pointermove',look,{passive:true,signal})
    restart()
  }catch{ready.value=false}
})
onBeforeUnmount(()=>{
  stop.abort()
  sensor?.disconnect()
  observer?.disconnect()
  cancelAnimationFrame(frame)
  scene.traverse(node=>{node.geometry?.dispose();node.material?.dispose()})
  yellow.dispose()
  ink.dispose()
  shine.dispose()
  sphere.dispose()
  if(context && !context.isContextLost())renderer?.forceContextLoss()
  renderer?.dispose()
})
</script>
<template>
  <span class="bean" aria-hidden="true">
    <span v-if="!ready" class="fallback">◕‿◕</span>
    <canvas ref="canvas"/>
  </span>
</template>
<style scoped>
.bean{display:grid;place-items:center;position:relative;width:48px;height:48px;pointer-events:none;filter:drop-shadow(0 2px 4px #de8c3140)}
.bean canvas{position:absolute;width:68px;height:68px;max-width:none}
.fallback{width:38px;height:38px;background:radial-gradient(circle at 40% 20%,#fff59e,#ffbd22);border-radius:50%;font:700 12px/38px system-ui;text-align:center;color:#432c14}
</style>
