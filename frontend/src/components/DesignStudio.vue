<script setup>
import { onMounted, onUnmounted, ref, defineAsyncComponent } from "vue";
import BrandConstructionLab from "./BrandConstructionLab.vue";
import ToastStack from "./ToastStack.vue";
import SurfaceSpecimen from "./SurfaceSpecimen.vue";
const OrbMotionLab = defineAsyncComponent(() => import("./OrbMotionLab.vue"));

const root = ref(null);
import emblaCarouselVue from "embla-carousel-vue";
import {watchEffect} from "vue";
import {reducedMotion} from "../chatStream.js";
const [rail,carousel]=emblaCarouselVue({align:"start",duration:22});
const slide=ref(0), notice=ref("");
watchEffect(cleanup=>{
  const api=carousel.value;
  if(!api)return;
  const sync=()=>{slide.value=api.selectedScrollSnap();};
  sync();api.on("select",sync).on("reInit",sync);
  cleanup(()=>api.off("select",sync).off("reInit",sync));
});
const plates = [
  {id:"entity",name:"命名实体",kind:"NER",lead:"傍晚的",mark:"东湖",tail:"，留住了最后一抹霞光。",tag:"地点"},
  {id:"keyword",name:"关键词",kind:"KEY",lead:"小组把",mark:"城市记忆",tail:"定为本次访谈的主题。",tag:"主题"},
  {id:"verb",name:"词性",kind:"POS",lead:"研究者将散落的访谈记录",mark:"归档",tail:"，留待复核。",tag:"动词"},
  {id:"feedback",name:"操作反馈",kind:"UI"},
];
function jump(index){carousel.value?.scrollTo(index,reducedMotion());}
function advance(step){jump((slide.value+step+plates.length)%plates.length);}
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
        <article class="foundation-card plate-card" data-arrive>
          <header class="plate-head"><h3>交互图册</h3><span>{{String(slide+1).padStart(2,'0')}} / {{String(plates.length).padStart(2,'0')}}</span></header>
          <div class="layers" role="group" aria-label="图册页"><button v-for="(item,i) in plates" :key="item.id" type="button" :aria-pressed="slide===i" @click="jump(i)">{{item.name}}</button></div>
          <div ref="rail" tabindex="0" class="specimen-rail" role="region" aria-roledescription="轮播" aria-label="设计规范交互图册"
               @keydown.left.prevent="advance(-1)" @keydown.right.prevent="advance(1)" @keydown.home.prevent="jump(0)" @keydown.end.prevent="jump(plates.length-1)">
            <div class="specimen-strip"><div v-for="(item,i) in plates" :key="item.id" :aria-hidden="slide!==i" :inert="slide!==i" role="group" aria-roledescription="幻灯片" :aria-label="(i+1)+' / '+plates.length+' '+item.name">
              <div class="plate-sheet"><div class="plate-kicker">{{item.kind}} <span>{{item.name}}</span></div>
                <template v-if="item.id!=='feedback'">
                  <p class="line-reading">{{item.lead}}<strong :class="item.id">{{item.mark}}</strong>{{item.tail}}</p>
                  <div class="layer-readout"><span>{{item.mark}}</span><i aria-hidden="true">→</i><b>{{item.tag}}</b></div>
                </template>
                <template v-else><p class="line-reading">标注保存</p>
                  <div class="demo-actions"><button type="button" @click="notice='标注已保存'">保存成功</button><button type="button" @click="notice='保存失败，请稍后重试'">保存失败</button></div>
                </template>
              </div>
            </div></div>
          </div>
          <footer class="rail-nav"><span aria-live="polite">{{plates[slide].name}}</span>
            <button type="button" aria-label="上一页图册" @click="advance(-1)">←</button><button type="button" aria-label="下一页图册" @click="advance(1)">→</button>
          </footer>
        </article>
      </div>
      <div class="index-row" data-arrive><a href="/reference/design/dashboard-preview.html#typography">查阅完整图册 <span aria-hidden="true">↗</span></a></div>
    </section>
    <section id="orb-study" class="book-section motion-section" aria-label="灵动球动效" data-arrive><div class="small-cap">03 / MOTION</div><OrbMotionLab /></section>
    <ToastStack :notice="notice" @received="notice = ''"/>
  </div>
</template>
<style scoped>
.plate-head,.plate-kicker{display:flex;align-items:center;justify-content:space-between;gap:10px}
.plate-head{margin-bottom:12px}.plate-head h3{margin:0}.plate-head>span,.plate-kicker{font:550 11px/1.4 var(--mono,monospace);color:var(--text-2);letter-spacing:.06em;font-variant-numeric:tabular-nums}
.plate-kicker span,.layer-readout b,.demo-actions button{font:550 12px/1.4 var(--font-body,system-ui);letter-spacing:0}
.plate-sheet{margin:10px 3px 2px;padding:14px 16px;min-height:145px;box-sizing:border-box;border:1px solid var(--line);border-radius:var(--radius-card,12px);background:var(--bg);display:flex;flex-direction:column;justify-content:space-between}
.plate-sheet .line-reading{margin:12px 0;font-size:clamp(16px,1.5vw,21px)}.plate-sheet strong{font-weight:600;padding:1px 2px}
.plate-sheet .layer-readout{align-items:center}.layer-readout i{font:inherit;color:var(--text-2)}.layer-readout b,.demo-actions button{border-radius:6px;padding:3px 8px;background:var(--bg-muted);color:var(--text)}
.demo-actions{display:flex;flex-wrap:wrap;gap:6px}.demo-actions button{cursor:pointer;border:1px solid var(--line);min-height:29px}.demo-actions button:first-child{background:var(--ink-action);color:var(--on-ink)}
.specimen-rail:focus-visible{outline:2px solid var(--accent);outline-offset:2px}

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
