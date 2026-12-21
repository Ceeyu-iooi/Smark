<script setup>
import { computed, ref } from "vue";
import { layerLabels, modeIds, modeLabels, rateText } from "../researchPresentation.js";
import rounds from "../researchRounds.json";
const layer = ref("events");
const options = ["events", "ner", "relations"];
const series = computed(() => modeIds.map(id => ({
  id, name: modeLabels[id],
  points: rounds.map(run => ({...run[id], value: run[id][layer.value]}))
})));
</script>
<template>
  <section class="ar-panel">
    <header class="ar-panelhead">
      <div><span class="ar-index">固定对照 · 8 篇原创短文</span><h2>提示调整后的得失</h2></div>
      <div class="ar-switch" role="group" aria-label="对照图层">
        <button v-for="id in options" :key="id" :aria-pressed="layer===id" @click="layer=id">{{layerLabels[id]}}</button>
      </div>
    </header>
    <p class="ar-note">每列为同一批样例的一次运行。上方为严格匹配 F1，下方为全部 88 个图层请求的完成数。事件只有一个阳性样例。</p>
    <div class="rounds">
      <article v-for="row in series" :key="row.id">
        <strong>{{row.name}}</strong>
        <div class="columns">
          <div v-for="(p,i) in row.points" :key="i">
            <b>{{rateText(p.value)}}</b>
            <div class="axis"><i v-if="p.value!=null" :style="{height:p.value*100+'%'}"/></div>
            <small>{{rounds[i].version}}</small>
            <span>{{p.completed}} / 88</span>
          </div>
        </div>
      </article>
    </div>
    <p class="ar-note">2.15.1 基线　·　2.15.2 区分撤诉申请与裁定　·　2.15.3 增加标签和原文校验提示　·　2.15.4 复核诉讼身份方向。远程输出会波动。</p>
  </section>
</template>
<style scoped>
.rounds{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(245px,100%),1fr));gap:24px;margin:22px 0}
article{--series:#128678;color:var(--ar-ink)}
article:nth-child(2){--series:#5277c8}
article:nth-child(3){--series:#b96a24}
.columns{display:grid;grid-template-columns:repeat(3,1fr);margin-top:16px;text-align:center;font-variant-numeric:tabular-nums;font-size:13px}
.axis{height:92px;margin:8px 0;display:flex;align-items:end;justify-content:center;border-block:1px solid var(--ar-line);background:linear-gradient(transparent 49%,var(--ar-line) 50%,transparent 51%)}
.axis i{background:var(--series);width:42%;border-radius:4px 4px 0 0}
small{display:block;color:var(--ar-sub);margin-bottom:8px}
</style>
