document.querySelectorAll('[data-demo]').forEach(button=>button.addEventListener('click',()=>{document.querySelector('#demoStatus').textContent=button.dataset.demo;}));

// Scroll reveals never control data or interaction availability.
const revealObserver = typeof IntersectionObserver === "function" && new IntersectionObserver(entries => {
  for (const entry of entries) if (entry.isIntersecting) {
    entry.target.classList.add('scroll-visible'); revealObserver.unobserve(entry.target);
  }
}, { threshold: 0.06 });
for (const card of document.querySelectorAll('.demo-card, .utility-card, .spec-extract')) {
  const siblings = [...card.parentElement.children];
  card.style.setProperty('--scroll-delay', `${Math.min(siblings.indexOf(card),5)*55}ms`);
  if (revealObserver) { card.classList.add('scroll-reveal'); revealObserver.observe(card); }
}
document.querySelectorAll('[data-reading]').forEach(button=>button.addEventListener('click',()=>{document.querySelectorAll('[data-reading]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));document.querySelector('#readingStatus').textContent=`当前选择：${button.dataset.reading}`;}));
document.querySelector('#previewSearch').addEventListener('input',event=>{document.querySelector('#searchStatus').textContent=event.target.value?`正在查找：“${event.target.value}”`:'输入内容体验搜索反馈';});
document.querySelectorAll('[data-width]').forEach(button=>button.addEventListener('click',()=>{const width=Number(button.dataset.width);document.querySelectorAll('[data-width]').forEach(item=>item.classList.toggle('selected',item===button));const demo=document.querySelector('#responsiveDemo');demo.style.maxWidth=`${width}px`;demo.classList.toggle('narrow',width<=833);document.querySelector('#responsiveStatus').textContent=`布局示例：${width}px`;}));

document.querySelectorAll('[data-layer]').forEach(button=>button.addEventListener('click',()=>{const enabled=button.getAttribute('aria-pressed')!=='true';button.setAttribute('aria-pressed',String(enabled));document.querySelector('#annotationDemo').classList.toggle(`has-${button.dataset.layer}`,enabled);}));
document.querySelectorAll('[data-hint]').forEach(word=>{for(const event of ['pointerenter','focus','click'])word.addEventListener(event,()=>{document.querySelector('#annotationHint').textContent=`${word.textContent} · ${word.dataset.hint}`;});});
document.querySelector('#replayDemo').addEventListener('click',()=>{const demo=document.querySelector('#annotationDemo');demo.classList.remove('demo-replay');requestAnimationFrame(()=>requestAnimationFrame(()=>demo.classList.add('demo-replay')));});
document.querySelectorAll('.demo-token').forEach((word,index)=>word.style.setProperty('--delay',`${index*45}ms`));

document.querySelector('#previewSettings').addEventListener('click',()=>document.querySelector('#readingDialog').showModal());
document.querySelector('#demoSize').addEventListener('input',event=>{document.querySelector('#annotationDemo').style.setProperty('--demo-text-size',`${event.target.value}px`);document.querySelector('#demoSizeValue').textContent=`${event.target.value}px`;});
document.querySelector('#reducedMotion').addEventListener('change',event=>{document.documentElement.dataset.motion=event.target.checked?'reduced':'full';});

const pointerDesignTip=document.querySelector('#pointerDesignTip');
function hidePointerDesignTip(){pointerDesignTip.hidden=true;}
document.querySelectorAll('[data-pointer-tip],[data-hint]').forEach(element=>{
 const show=event=>{pointerDesignTip.textContent=element.dataset.pointerTip||element.dataset.hint;pointerDesignTip.hidden=false;const target=element.getBoundingClientRect(),box=pointerDesignTip.getBoundingClientRect();const x=event.clientX??target.left,y=event.clientY??target.bottom;pointerDesignTip.style.left=`${Math.max(8,Math.min(x+14,innerWidth-box.width-8))}px`;pointerDesignTip.style.top=`${Math.max(8,Math.min(y+18,innerHeight-box.height-8))}px`;};
 element.addEventListener('pointermove',show);element.addEventListener('focus',show);element.addEventListener('pointerleave',hidePointerDesignTip);element.addEventListener('blur',hidePointerDesignTip);
});
window.addEventListener('scroll',hidePointerDesignTip,true);window.addEventListener('resize',hidePointerDesignTip);document.addEventListener('keydown',event=>{if(event.key==='Escape')hidePointerDesignTip();});

document.querySelector('#specReplay').addEventListener('click',()=>{const workspace=document.querySelector('#specImmersive');workspace.classList.remove('spec-replaying');requestAnimationFrame(()=>requestAnimationFrame(()=>workspace.classList.add('spec-replaying')));});

function refreshSwatches() {
  const probe = document.createElement('canvas').getContext('2d');
  if (!probe) return;
  document.querySelectorAll('.swatch').forEach(tile => {
    const chip = tile.querySelector('.swatch-color'), value = tile.querySelector('code');
    if (!chip || !value) return;
    probe.fillStyle = getComputedStyle(chip).backgroundColor;
    value.textContent = probe.fillStyle;
  });
}
refreshSwatches();
new MutationObserver(refreshSwatches).observe(document.documentElement, { attributes:true, attributeFilter:['data-theme','data-material'] });
