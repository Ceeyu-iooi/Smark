import { createApp } from "vue";
import "bootstrap/dist/css/bootstrap.min.css";
import "../../docs/design/tokens.css";
import "./style.css";
import "./styles/workspace.css";
import "./styles/settings.css";
import "./styles/developer.css";
import "./styles/git.css";

import SessionGate from "./components/SessionGate.vue";
import "./styles/collaboration.css";

import { reveal } from "./motion.js";
import "./styles/interaction.css";
import "./styles/review-workspace.css";
import "./styles/papilot/shell.css";
import "./styles/papilot/settings.css";
import "./styles/papilot/appearance-settings.css";
import "./styles/papilot/library-panel.css";
import "./styles/lingxi-charts.css";
import "./styles/evidence-charts.css";
import "./styles/papilot-workspace.css";
import "./styles/papilot-refinement.css";
import "./styles/paper.css";
import "./styles/studio.css";
import "./styles/team.css";

try {
  // Settings are mounted on demand, so system changes belong to the application shell.
  const colorScheme = matchMedia("(prefers-color-scheme: dark)");
  colorScheme.addEventListener("change", event => {
    if (localStorage.getItem("semanote.themeMode") !== "system") return;
    document.documentElement.dataset.theme = event.matches ? "dark" : "light";
    localStorage.setItem("semanote.theme", document.documentElement.dataset.theme);
  });
  const followsSystem = localStorage.getItem('semanote.themeMode') === 'system';
  document.documentElement.dataset.theme = (followsSystem ? colorScheme.matches : localStorage.getItem("semanote.theme") === "dark") ? "dark" : "light";
  const preferences = JSON.parse(
    localStorage.getItem("semanote.preferences") || "{}",
  );
  document.documentElement.dataset.motion = preferences.reduceMotion
    ? "reduced"
    : "full";
} catch {
  /* Ignore corrupt reading preferences. */
}

import Skeleton from "./components/Skeleton.vue";
import "./styles/insights.css";
import "./styles/flow.css";
import "./styles/smark.css";
import "./styles/materials.css";
import { initMaterial } from "./material.js";
initMaterial();
// Measure the selected control after layout, including font or viewport changes.
const slide={
  mounted(el){
    function align(){
      const selected=el.querySelector('[aria-current],[aria-pressed="true"]');
      if (el.classList.contains('glass-tabs')) {
        const tabs = Array.from(el.querySelectorAll('button'));
        const style = getComputedStyle(el);
        const chrome = 2 * (parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth));
        const gap = parseFloat(style.columnGap) || 0;
        el.style.width = Math.ceil(tabs.reduce((width, tab) => width + tab.offsetWidth, chrome + gap * (tabs.length - 1))) + 'px';
      }
      if(!selected)return;
      el.style.setProperty('--sx',selected.offsetLeft+'px');
      el.style.setProperty('--sw',selected.offsetWidth+'px');
      el.style.setProperty('--sy',selected.offsetTop+'px');
      el.style.setProperty('--sh',selected.offsetHeight+'px');
    }
    el.classList.add('slide-track');
    el.measure=align;
    el.sensor=new ResizeObserver(align);
    el.sensor.observe(el);
    el.querySelectorAll('button').forEach(node=>el.sensor.observe(node));
    align();
  },
  updated(el){el.measure()},
  unmounted(el){el.sensor.disconnect()}
};
createApp(SessionGate).component('Skeleton',Skeleton).directive('slide',slide).directive("reveal", reveal).mount("#app");
