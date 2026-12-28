<script setup>
import { computed, ref } from "vue";
const radius = ref(14);
const lift = ref(8);
const mode = ref("preview");
const palette = ref("ink");
const surfaces = [
  ["ink", "墨黑", "var(--ink-action)", "var(--on-ink)"],
  ["blue", "交互蓝", "var(--primary)", "white"],
  ["jade", "印章绿", "var(--stamp)", "white"],
];
const color = computed(() => surfaces.find(([key]) => key === palette.value));
const cardStyle = computed(() => ({
  borderRadius: radius.value+'px',
  '--sample-lift': lift.value+'px',
  '--sample-accent': color.value[0]==='ink'?'var(--accent)':color.value[2],
  '--sample-shadow': lift.value
    ? '0 '+lift.value+'px '+(lift.value*2.8)+'px -'+(lift.value*.55)+'px color-mix(in srgb, var(--sample-accent) 22%, transparent)'
    : 'none',
}));
const cssText = computed(() => '.annotation-card {\n  --sample-accent: '+cardStyle.value['--sample-accent']+';\n  background: var(--raised);\n  border: 1px solid color-mix(in srgb, var(--sample-accent) 32%, var(--line));\n  border-radius: '+cardStyle.value.borderRadius+';\n  box-shadow: '+cardStyle.value['--sample-shadow']+';\n}\n.annotation-card .tag {\n  background: '+color.value[2]+';\n  color: '+color.value[3]+';\n}');
</script>
<template>
  <section class="sample-editor" aria-labelledby="components-label">
    <div class="sample-header"><div><span class="micro">01 / COMPONENTS</span><h2 id="components-label">标注卡片</h2></div>
      <div class="view-choice" :data-mode="mode" role="group" aria-label="显示内容"><button type="button" :aria-pressed="mode==='preview'" @click="mode='preview'">预览</button><button type="button" :aria-pressed="mode==='css'" @click="mode='css'">CSS</button></div>
    </div>
    <div class="editor-body"><div class="sample-frame">
      <article v-if="mode==='preview'" class="annotation-card" :style="cardStyle"><div class="sample-meta"><span :style="{background:color[2],color:color[3]}" class="tag">命名实体</span><small>NER · 01</small></div>
      <p>雨后的<mark>东湖</mark>，藏着另一种蓝。</p><div class="sample-foot"><span class="key">地点</span><span class="evidence">东湖</span><span aria-hidden="true">↗</span></div></article>
      <pre v-else tabindex="0" aria-label="当前卡片的 CSS"><code>{{ cssText }}</code></pre>
    </div>
    <fieldset><legend>外观参数</legend>
      <label for="spec-radius">面板圆角 <output for="spec-radius">{{radius}} px</output></label><input id="spec-radius" type="range" min="0" max="32" v-model.number="radius">
      <label for="spec-lift">悬浮高度 <output for="spec-lift">{{lift}} px</output></label><input id="spec-lift" type="range" min="0" max="24" v-model.number="lift">
      <div class="color-label">标签色</div><div class="color-choices" role="group" aria-label="标签色"><button v-for="[key,label,fill] in surfaces" :key="key" type="button" :aria-label="label" :title="label" :aria-pressed="palette===key" @click="palette=key"><i :style="{background:fill}"></i><span v-if="palette===key">{{label}}</span></button></div>
    </fieldset></div>
  </section>
</template>
<style scoped>
.sample-editor{overflow:hidden;border:1px solid var(--line);border-radius:var(--radius-card,14px);background:var(--raised);color:var(--text);box-shadow:var(--shadow-card,var(--paper-shadow))}.sample-header{padding:19px 22px;display:flex;align-items:center;justify-content:space-between;gap:10px}.sample-header h2{margin:4px 0 0;font-size:20px;color:var(--text)}.micro,.sample-meta small,.sample-foot .key,output{font:11px/1.4 var(--mono,monospace);letter-spacing:.04em;color:var(--text-2)}.view-choice{position:relative;display:grid;grid-template-columns:1fr 1fr;isolation:isolate;align-items:center;padding:3px;border:1px solid var(--line);background:var(--bg-subtle);border-radius:24px}.view-choice button,.color-choices button{border:0;background:transparent;color:var(--text-2);padding:5px 12px;font-size:12px;min-height:32px;border-radius:20px}.view-choice::before{content:"";position:absolute;inset:3px auto 3px 3px;width:calc((100% - 6px)/2);border-radius:20px;background:var(--ink-action);transition:transform 190ms var(--ease,ease-out);z-index:-1}.view-choice[data-mode=css]::before{transform:translateX(100%)}.view-choice button[aria-pressed=true]{color:var(--on-ink)}html[data-motion=reduced] .view-choice::before{transition:none}@media(prefers-reduced-motion:reduce){.view-choice::before{transition:none}}.editor-body{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(180px,1fr);border-top:1px solid var(--line)}
.sample-frame{display:grid;place-items:center;padding:clamp(20px,4vw,48px);min-height:280px;background:var(--bg-subtle);min-width:0;overflow:auto}.annotation-card{background:var(--raised);border:1px solid var(--line);width:min(100%,360px);padding:clamp(16px,2vw,26px);overflow:hidden;color:var(--text)}.annotation-card p{font-size:clamp(17px,2vw,23px);line-height:1.7;font-weight:550;margin:22px 0}.annotation-card mark{padding:1px 4px;background:var(--annotation-location-bg);color:var(--annotation-location);border-radius:3px}.sample-meta,.sample-foot{display:flex;align-items:center;gap:8px}.sample-meta{justify-content:space-between}.tag{border-radius:999px;padding:4px 9px;font:600 11px/1.4 var(--font-body)}.sample-foot{border-top:1px solid var(--line);padding-top:12px;font-size:12px}.sample-foot>span:last-child{margin-left:auto;color:var(--text-2)}pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.6 var(--mono,monospace);color:var(--text);width:100%;text-align:left}code{color:inherit}fieldset{border:0;border-left:1px solid var(--line);margin:0;min-width:0;padding:26px;align-self:stretch}legend{font-size:14px;font-weight:600;float:none;width:auto;margin:0 0 15px;padding:0}label,.color-label{display:flex;justify-content:space-between;font-size:12px;align-items:center}input{width:100%;accent-color:var(--ink-action);height:24px;margin:0 0 10px}.color-choices{display:flex;gap:5px;flex-wrap:wrap;margin-top:5px}.color-choices button{border:1px solid var(--line);display:inline-flex;align-items:center;gap:4px;padding:4px 8px}.color-choices i{display:block;width:11px;height:11px;border-radius:50%}button:focus-visible,input:focus-visible,pre:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media(max-width:680px){.editor-body{grid-template-columns:1fr}.sample-frame{min-height:220px}fieldset{border-left:0;border-top:1px solid var(--line);padding:16px 20px}.color-choices button{min-height:36px}}

.sample-frame{background:radial-gradient(ellipse at 48% 64%,color-mix(in srgb,var(--accent) 7%,transparent),transparent 62%),var(--bg-subtle)}
.annotation-card{border-color:color-mix(in srgb,var(--sample-accent) 32%,var(--line));box-shadow:var(--sample-shadow)}
@media(hover:hover) and (prefers-reduced-motion:no-preference){html:not([data-motion=reduced]) .annotation-card{transition:transform 180ms ease;}html:not([data-motion=reduced]) .annotation-card:hover{transform:translateY(calc(-.2 * var(--sample-lift)))}}
html[data-material=neo] .annotation-card{border-color:var(--material-edge);box-shadow:calc(var(--sample-lift) * .4) calc(var(--sample-lift) * .4) var(--material-edge)}
@media(forced-colors:active){.annotation-card{border-color:CanvasText;box-shadow:none}}
</style>
