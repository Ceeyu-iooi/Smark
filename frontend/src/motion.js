/** Animate presentation only; content stays complete and immediately interactive. */
export const reveal = {
  mounted(element, binding) {
    const media=matchMedia("(prefers-reduced-motion: reduce)");
    const reduced=()=>document.documentElement.dataset.motion==="reduced" || media.matches;
    if (reduced() || !("IntersectionObserver" in window)) return;
    element.classList.add("reveal-pending");
    element.style.setProperty("--arrival-delay",`${Math.max(0,Math.min(Number(binding.value) || 0, 7)) * 45}ms`);
    let observer,preferences;
    const clear=()=>{
      observer?.disconnect();preferences?.disconnect();
      media.removeEventListener("change",syncMotion);
      element.removeEventListener("focusin",finishNow);
      element.removeEventListener("transitionend",finishTransition);
    };
    const finishNow=()=>{
      element.classList.remove("reveal-pending","reveal-visible");
      element.style.removeProperty("--arrival-delay");
      clear();
    };
    const syncMotion=()=>{if(reduced())finishNow();};
    const finishTransition=event=>{
      if(event.target===element && event.propertyName==="opacity" && element.classList.contains("reveal-visible"))finishNow();
    };
    observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){
        element.classList.add("reveal-visible");
        observer.disconnect();
      }
    },{threshold:.04});
    preferences=new MutationObserver(syncMotion);
    preferences.observe(document.documentElement,{attributes:true,attributeFilter:["data-motion"]});
    media.addEventListener("change",syncMotion);
    element.addEventListener("focusin",finishNow);
    element.addEventListener("transitionend",finishTransition);
    observer.observe(element);
    element.revealCleanup=clear;
  },
  unmounted(element){element.revealCleanup?.();},
};
