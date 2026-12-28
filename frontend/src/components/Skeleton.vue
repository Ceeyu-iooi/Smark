<script setup>
import { computed } from 'vue';
const props=defineProps({layout:{type:String,default:'list'}});
const groups={
  dashboard:['balance','summary','members','heat','pie'],statistics:['pills','bars','pie'],team:['pills','tasks'],users:['members'],
  workspace:['editor','outline'],library:['library','preview'],jobs:['filters','tasks'],
  logs:['filters','metrics','bars'],usage:['filters','metrics','bars'],insights:['preview','outline'],
  developer:['tabs','hero','cards'],chart:['bars','words'],'library-list':['libraryRows'],stages:['stages'],commit:['commit']
};
const parts=computed(()=>groups[props.layout]||['rows']);
const title=computed(()=>['dashboard','statistics','workspace','library','jobs','logs','insights','developer'].includes(props.layout));
</script>
<template>
  <section class="surface-skeleton" role="status" aria-label="正在载入界面" :data-layout="layout">
    <header v-if="title" aria-hidden="true"><b class="line lead"/><i class="stub"/></header>
    <div class="shell" aria-hidden="true" :class="{'dashboard-grid':layout==='dashboard'}">
      <div v-for="part in parts" :key="part" class="part" :data-part="part" :class="{'dashboard-distribution':part==='heat','dashboard-recent':part==='members' && layout==='dashboard'}">
        <template v-if="['filters','tabs'].includes(part)"><i v-for="n in 4" :key="n" class="stub"/></template>
        <template v-else-if="['metrics','pills','cards'].includes(part)"><div v-for="n in part==='metrics'?5:part==='cards'?3:4" :key="n" class="metric"><i class="line"/><b class="value"/></div></template>
        <template v-else-if="part==='balance'||part==='summary'"><div v-for="n in 2" :key="n" class="metric"><i class="line"/><b class="value"/><i class="track"/></div></template>
        <template v-else-if="part==='pie'||part==='heat'||part==='bars'||part==='words'"><b class="line lead"/><div v-if="part==='pie'" class="pie"/><div v-else-if="part==='heat'" class="heat"><i v-for="n in 168" :key="n"/></div><div v-else-if="part==='bars'" class="bars"><i v-for="n in 13" :key="n" :style="{height:(22+(n*17)%69)+'%'}"/></div><div v-else class="words"><i v-for="n in 10" :key="n" class="stub"/></div></template>
        <template v-else><b v-if="!['libraryRows','stages','commit'].includes(part)" class="line lead"/>
          <div v-for="n in (part==='stages'?3:part==='editor'||part==='preview'?8:5)" :key="n" class="row-shape">
            <i v-if="['members','tasks','library','libraryRows','outline','stages','commit'].includes(part)" class="dot"/>
            <i class="line" :style="{width:(54+(n*7)%36)+'%'}"/><i v-if="part==='members'||part==='tasks'" class="stub"/>
          </div></template>
      </div>
    </div>
  </section>
</template>
<style scoped>
.surface-skeleton{--ghost:color-mix(in srgb,var(--text,#273b55) 9%,transparent);--edge:color-mix(in srgb,var(--text,#273b55) 7%,transparent);width:100%;min-width:0}
.surface-skeleton header,.row-shape{display:flex;align-items:center;gap:12px}.surface-skeleton header{justify-content:space-between;margin:12px 0 22px}
.shell{display:grid;gap:clamp(12px,1.35vw,24px);min-width:0}.part{background:var(--raised,transparent);padding:clamp(12px,1.2vw,20px);border:1px solid var(--edge);border-radius:var(--r-lg,16px);min-width:0;overflow:hidden}
.surface-skeleton :is(i,b,.track){display:block;background:var(--ghost);animation:surface-pulse 1.7s ease-in-out infinite alternate}
.line{height:9px;width:42%;border-radius:5px}.line.lead{width:clamp(75px,40%,155px);height:14px}.stub{width:70px;height:24px;border-radius:8px}.value{width:68px;height:25px;border-radius:6px}.dot{width:23px;height:23px;border-radius:50%;flex:none}.track{height:5px;width:100%;border-radius:4px}.metric{min-width:0;display:grid;align-content:start;gap:16px;padding:8px 0 16px}
.part>.metric+.metric{border-top:1px solid var(--edge);padding-top:18px}.row-shape{height:38px;border-bottom:1px solid var(--edge)}.row-shape:last-child{border:0}.row-shape .stub{height:14px;max-width:15%;margin-left:auto}
[data-part=heat]{grid-column:span 2}.heat{display:grid;grid-template-columns:repeat(24,minmax(0,1fr));gap:3px;margin-top:20px}.heat i{aspect-ratio:1;border-radius:2px}.pie{margin:22px auto;width:min(44%,125px);aspect-ratio:1;border-radius:50%;border:14px solid var(--ghost)}.bars{height:120px;display:flex;gap:4%;align-items:flex-end;margin:22px 0 4px}.bars i{flex:1;border-radius:4px 4px 0 0}.words,[data-part=filters],[data-part=tabs]{display:flex;flex-wrap:wrap;gap:9px}.words{margin:20px 0}.words i:nth-child(3n){width:45px}
[data-part=pills],[data-part=metrics],[data-part=cards]{display:grid;grid-column:1/-1;grid-template-columns:repeat(auto-fit,minmax(min(110px,100%),1fr));gap:12px;padding:0;border:0;background:none}
:is([data-part=pills],[data-part=metrics],[data-part=cards])>.metric{border:1px solid var(--edge);padding:16px;border-radius:var(--r-lg,16px)}
[data-layout=statistics] .shell,[data-layout=chart] .shell{grid-template-columns:1.4fr 1fr}[data-layout=workspace] .shell,[data-layout=insights] .shell{grid-template-columns:minmax(0,2fr) minmax(0,1fr)}[data-layout=library] .shell{grid-template-columns:minmax(0,1fr) minmax(0,1.45fr)}
[data-part=editor],[data-part=preview]{min-height:345px}.part:is([data-part=libraryRows],[data-part=stages],[data-part=commit]){padding:0;border:0;background:none}.part[data-part=balance],.part[data-part=summary]{min-height:185px}
@keyframes surface-pulse{to{opacity:.52}}@media(max-width:1200px){[data-part=heat]{grid-column:auto}}
@media(max-width:680px){.surface-skeleton .shell{grid-template-columns:minmax(0,1fr)}.part{grid-column:auto}.heat{gap:2px}}
@media(prefers-reduced-motion:reduce){.surface-skeleton :is(i,b,.track){animation:none}}
</style>
