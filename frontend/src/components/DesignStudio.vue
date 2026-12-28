<script setup>
import { onMounted, onUnmounted, ref, defineAsyncComponent } from "vue";
import BrandConstructionLab from "./BrandConstructionLab.vue";
import SurfaceSpecimen from "./SurfaceSpecimen.vue";
const OrbMotionLab = defineAsyncComponent(() => import("./OrbMotionLab.vue"));

const root = ref(null);
import emblaCarouselVue from "embla-carousel-vue";
import {watchEffect} from "vue";
import {reducedMotion} from "../chatStream.js";
const [rail,carousel]=emblaCarouselVue({align:"start",duration:22});
const slide=ref(0);
watchEffect(cleanup=>{
  const api=carousel.value;
  if(!api)return;
  const sync=()=>{slide.value=api.selectedScrollSnap();};
  api.on("select",sync);
  cleanup(()=>api.off("select",sync));
});
const layers = [
  ["entity", "命名实体", "地点", "东湖"],
  ["keyword", "关键词", "主题", "阅读"],
  ["verb", "词性", "动词", "遇见"],
];
function advance(step){
  const target=(slide.value+step+layers.length)%layers.length;
  carousel.value?.scrollTo(target,reducedMotion());
}
const palette = [
  ["画布","--bg"],["墨色","--ink-action"],["选择","--primary"],
  ["人物","--annotation-person"],["时间","--annotation-time"],["地点","--annotation-location"],
];
const colors = ref({});
let themeObserver, observer;
function updateColors() {
  const style = getComputedStyle(root.value);
  colors.value = Object.fromEntries(palette.map(([, token]) => [token, style.getPropertyValue(token).trim()]));
}
onMounted(() => {
  updateColors();
  themeObserver = new MutationObserver(updateColors);
  themeObserver.observe(document.documentElement, {attributes:true,attributeFilter:["data-theme","data-material","style"]});
  if (!("IntersectionObserver" in window)) return;
  // Only newly visible content animates. Never hide off-screen keyboard targets.
  observer = new IntersectionObserver((entries) => {
    for (const {target,isIntersecting} of entries) if (isIntersecting) {
      target.classList.add("arrived");
      observer.unobserve(target);
    }
  }, {threshold:0.04});
  for (const el of root.value.querySelectorAll("[data-arrive]")) observer.observe(el);
});
onUnmounted(() => { observer?.disconnect(); themeObserver?.disconnect(); });
</script>

<template>
  <div class="design-book" ref="root">
    <div class="mastline"><span>SMARK <i>/</i> DESIGN SYSTEM</span><span class="plate">设计规范</span></div>
    <section class="book-hero" aria-labelledby="book-title">
      <div class="hero-intro"><h1 id="book-title"><span>智能标注，</span><span>让文本结构可视化<span class="period">。</span></span></h1>

        <nav class="book-links" aria-label="设计规范章节"><a href="#component-study">组件 <span>01</span></a><a href="#foundation-study">基础 <span>02</span></a><a href="#orb-study">动效 <span>03</span></a></nav>
      </div>
      <BrandConstructionLab />
    </section>
    <div id="component-study" class="book-section" data-arrive><SurfaceSpecimen /></div>
    <section id="foundation-study" class="book-section" aria-labelledby="foundation-title">
      <header class="book-heading" data-arrive><span class="small-cap">02 / FOUNDATIONS</span><h2 id="foundation-title">文字与语义</h2></header>
      <div class="foundation-grid">
        <article class="foundation-card" data-arrive><h3>语义色板</h3><div class="swatches"><div v-for="[name,token] in palette" :key="token"><i :style="{background:'var('+token+')'}"></i><span>{{name}}</span><small>{{ colors[token] }}</small></div></div></article>
        <article class="foundation-card" data-arrive><h3>标注图层</h3><div class="layers" role="group" aria-label="标注图层"><button v-for="[key,name] in layers" :key="key" type="button" :aria-pressed="layers[slide][0]===key" @click="carousel?.scrollTo(layers.findIndex(row=>row[0]===key),reducedMotion())">{{name}}</button></div>
          <div ref="rail" tabindex="0" @keydown.left.prevent="advance(-1)" @keydown.right.prevent="advance(1)" class="specimen-rail" role="region" aria-roledescription="轮播" aria-label="标注示例"><div class="specimen-strip">
            <div v-for="([layer,name,label,sample],index) in layers" :key="layer" :aria-hidden="slide!==index">
            <p class="line-reading">在<span :class="{entity:layer==='entity'}">东湖</span>边，<span :class="{verb:layer==='verb'}">遇见</span>一场关于<span :class="{keyword:layer==='keyword'}">阅读</span>的讨论。</p>
            <div class="layer-readout">{{label}} <span>{{sample}}</span></div>
            </div>
          </div></div>
          <footer class="rail-nav">
            <span aria-live="polite">{{slide+1}} / {{layers.length}}　{{layers[slide][1]}}</span>
            <button aria-label="上一个标注示例" @click="advance(-1)">←</button>
            <button aria-label="下一个标注示例" @click="advance(1)">→</button>
          </footer>
        </article>
      </div>
      <div class="index-row" data-arrive><a href="/reference/design/dashboard-preview.html#typography">查阅完整图册 <span aria-hidden="true">↗</span></a></div>
    </section>
    <section id="orb-study" class="book-section motion-section" aria-label="灵动球动效" data-arrive><div class="small-cap">03 / MOTION</div><OrbMotionLab /></section>
  </div>
</template>
<style scoped>
.design-book{max-width:1240px;margin:0 auto;padding:clamp(20px,3.2vw,48px) clamp(16px,4vw,68px) 64px;color:var(--text);font-family:var(--font-body);overflow-wrap:break-word}
.mastline,.small-cap,.book-links span{font:600 10px/1.45 var(--mono,ui-monospace,monospace);letter-spacing:.09em;color:var(--text-2)}.mastline{display:flex;justify-content:space-between;align-items:center;padding-bottom:12px;border-bottom:1px solid var(--line);color:var(--text)}.mastline i{font-style:normal;color:var(--text-3);margin:0 5px}.plate{font-family:var(--font-body);font-weight:500;letter-spacing:.06em}
.book-hero{display:grid;grid-template-columns:minmax(0,.96fr) minmax(320px,1.04fr);align-items:center;gap:clamp(24px,5vw,78px);padding:clamp(24px,4.5vw,70px) 0}.hero-intro h1{font-size:clamp(31px,3.75vw,58px);font-weight:670;letter-spacing:-.055em;line-height:1.17;margin:0;color:var(--text);text-wrap:balance}.period{color:var(--primary)}.hero-intro>p{margin:20px 0 0;font-size:clamp(14px,1.25vw,18px);color:var(--text-2)}.book-links{display:flex;gap:8px 19px;flex-wrap:wrap;margin-top:clamp(28px,4vw,54px)}.book-links a,.index-row a{color:var(--text);text-decoration:none}.book-links a{display:inline-flex;min-height:38px;align-items:center;gap:6px;font-weight:600;font-size:13px;border-bottom:1px solid var(--line-strong)}.book-links a:hover,.index-row a:hover{color:var(--primary);border-color:currentColor}.book-links span{font-size:9px}
.book-section{margin-top:clamp(16px,2.8vw,40px);scroll-margin-top:110px}#component-study{margin-top:0}.book-heading{margin:0 0 14px}.book-heading h2{font-size:clamp(22px,2.3vw,32px);font-weight:650;letter-spacing:-.03em;margin:4px 0 0;color:var(--text)}.foundation-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.foundation-card{min-width:0;border:1px solid var(--line);border-radius:var(--radius-card,14px);background:var(--raised);box-shadow:var(--shadow-card,var(--paper-shadow));padding:clamp(16px,2vw,26px)}.foundation-card h3{font-weight:600;font-size:17px;margin:0 0 16px;color:var(--text)}.swatches{display:grid;grid-template-columns:repeat(3,1fr);gap:12px 8px}.swatches>div{display:grid;grid-template-columns:14px minmax(0,1fr);align-items:center;gap:3px 5px;font-size:12px}.swatches i{width:13px;height:13px;border:1px solid var(--line);border-radius:50%}.swatches small{grid-column:1/-1;display:block;font:10px/1.5 var(--mono,monospace);color:var(--text-2);white-space:normal;overflow-wrap:anywhere}.layers{display:inline-flex;flex-wrap:wrap;gap:4px}.layers button{border:1px solid var(--line);border-radius:999px;color:var(--text-2);background:var(--bg);min-height:32px;padding:3px 9px;font-size:12px}.layers button[aria-pressed=true]{background:var(--ink-action);color:var(--on-ink);border-color:var(--ink-action)}.line-reading{font-size:clamp(15px,1.55vw,21px);line-height:1.8;margin:14px 0}.entity{color:var(--annotation-location);background:var(--annotation-location-bg);border-radius:3px}.keyword{text-decoration:underline wavy var(--annotation-keyword);text-underline-offset:4px}.verb{border-bottom:2px dotted var(--annotation-verb);color:var(--annotation-verb)}.layer-readout{display:flex;gap:10px;font-size:12px;font-weight:600}.layer-readout span{font-weight:400;color:var(--text-2)}.index-row{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:16px;padding:16px 0;border-block:1px solid var(--line)}.index-row p{font-weight:550;margin:2px 0 0}.index-row a{font-size:13px;display:inline-flex;align-items:center;min-height:38px;gap:6px}.motion-section>.small-cap{margin-bottom:8px}
.design-book :is(a,button):focus-visible{outline:2px solid var(--accent);outline-offset:3px}
@media(prefers-reduced-motion:no-preference){html:not([data-motion="reduced"]) .arrived{animation:studio-arrive .52s cubic-bezier(.2,.7,.2,1) backwards}.foundation-card:nth-child(2).arrived{animation-delay:65ms}@keyframes studio-arrive{from{opacity:.25;transform:translateY(-10px)}to{opacity:1;transform:none}}}
@media(max-width:760px){.book-hero{grid-template-columns:1fr;gap:20px}.book-links{margin-top:14px}.hero-intro>p{margin-top:10px}.foundation-grid{grid-template-columns:1fr}.book-section{scroll-margin-top:160px}}
.specimen-rail{overflow:hidden;min-width:0;touch-action:pan-y pinch-zoom;cursor:grab}.specimen-strip{display:flex}.specimen-strip>div{flex:0 0 100%;min-width:0}.foundation-card{min-width:0}
.rail-nav{display:flex;gap:8px;align-items:center;margin-top:16px;color:var(--text-2);font-size:13px}
.rail-nav span{margin-right:auto}
.rail-nav button{width:36px;height:36px;border-radius:50%;background:var(--bg-muted);border:0;color:var(--text)}
.rail-nav button:hover{background:var(--accent-soft);color:var(--accent)}

@font-face{font-family:SmarkBrush;src:url('../assets/smark-brush-title.woff2') format('woff2');font-style:normal;font-weight:400;font-display:swap}
.hero-intro{container-type:inline-size}
.hero-intro h1{font-family:SmarkBrush,"KaiTi","Kaiti SC",serif;font-weight:400;font-synthesis:none;font-size:clamp(25px,10.25cqi,59px);letter-spacing:-.025em;line-height:1.32}
.hero-intro h1>span{display:block;white-space:nowrap}
.design-book{--studio-edge:color-mix(in srgb,var(--accent) 21%,var(--line));--studio-surface:var(--raised);--studio-shadow:0 1px 2px rgb(17 28 55 / .04),0 10px 27px -17px rgb(23 42 84 / .25);--studio-shadow-hover:0 0 0 1px color-mix(in srgb,var(--accent) 13%,transparent),0 13px 33px -16px rgb(36 57 127 / .27)}
html[data-material=neo] .design-book{--studio-edge:var(--material-edge);--studio-shadow:3px 3px 0 var(--material-edge);--studio-shadow-hover:5px 5px 0 var(--material-edge)}
html[data-material=glass] .design-book{--studio-edge:var(--material-edge);--studio-surface:linear-gradient(145deg,var(--material-wash),transparent 60%),var(--material-pane);--studio-shadow:inset 0 1px 0 #ffffffab,0 12px 28px -16px rgb(42 78 125 / .26)}
.design-book :deep(:is(.foundation-card,.sample-editor,.orb-specimen)){border-color:var(--studio-edge);border-radius:var(--radius-card,14px);background:var(--studio-surface);box-shadow:var(--studio-shadow)}
.design-book :deep(:is(.foundation-card,.sample-editor,.orb-specimen)):focus-within{box-shadow:var(--studio-shadow-hover)}
@media(hover:hover){.design-book :deep(:is(.foundation-card,.sample-editor,.orb-specimen)):hover{box-shadow:var(--studio-shadow-hover)}}
@media(prefers-reduced-motion:no-preference){html:not([data-motion=reduced]) .foundation-card{transition:box-shadow .18s ease}}
@media(forced-colors:active){.design-book :deep(:is(.foundation-card,.sample-editor,.orb-specimen)){border:1px solid CanvasText;box-shadow:none}}
</style>
