// Adapt snapshot evidence into the SVG contract of the shipped Archify viewer.
import { eventLayout, relationshipLayout, nodeWidth, nodeHeight } from "./graphLayout.js";
export { timelineLayout } from "./graphLayout.js";

const ns = "http://www.w3.org/2000/svg";
const short = (value, limit) => Array.from(value || "").length > limit
  ? Array.from(value).slice(0, limit - 1).join("") + "…" : value || "";
const clean = value => String(value || "").replace(/[\u0000-\u001f]/g, " ");

// Keep the shipped viewer's common tools; replace the engineering glyphs only in this data view.
const glyphs = {
  PERSON: "M15 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0M5.5 19a6.5 5.5 0 0 1 13 0",
  ORGANIZATION: "M4 20h16M6 20V5l12-2v17M9 9h1m4 0h1m-6 4h1m4 0h1m-4 7v-3h2v3",
  LOCATION: "M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0M14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0",
  MONEY: "M5 11h14M5 15h14M12 11v9M6 4l6 7 6-7",
  TIME: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2",
  EVENT: "M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M8 3v4m8-4v4M4 10h16m-12 5 2.5 2.5L16 13",
  UNKNOWN: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M9.5 9a2.5 2.5 0 1 1 4 2c-1 .7-1.5 1.2-1.5 2.4M12 17h.01",
  ENDPOINT: "M14 6h4a3 3 0 0 1 0 6h-4m-4 0H6a3 3 0 0 0 0 6h4M7 15 17 9",
};

const workspaceStyles = `
  html[data-workspace-view] {
    --ws-wire:color-mix(in srgb, var(--ws-text-2) 62%, var(--ws-accent));
    --ws-ink:var(--ws-text); --ws-panel:var(--ws-bg);
  }
  html[data-workspace-view] .diagram-container {
    background:radial-gradient(color-mix(in srgb, var(--ws-wire) 15%, transparent) .85px, transparent 1px)
      center / 18px 18px var(--ws-panel);
  }
  html[data-workspace-view] .diagram-container > svg text {
    font-family:system-ui,"Microsoft YaHei",sans-serif; font-variant-numeric:tabular-nums;
  }
  .ws-person { --hue:var(--ws-annotation-person); }
  .ws-place { --hue:var(--ws-annotation-location); }
  .ws-organization { --hue:var(--ws-annotation-organization); }
  .ws-amber { --hue:var(--ws-amber-text); }
  .ws-rose { --hue:var(--ws-annotation-negative); }
  .ws-teal { --hue:var(--ws-stamp); }
  .ws-blue { --hue:var(--ws-accent); }
  .ws-node { --tone:color-mix(in srgb, var(--hue) 82%, var(--ws-ink)); }
  [data-theme=dark] .ws-node { --tone:color-mix(in srgb, var(--hue) 42%, white); }
  .ws-node .ws-surface {
    fill:color-mix(in srgb,var(--tone) 4%,var(--ws-panel));
    stroke:color-mix(in srgb,var(--tone) 36%,var(--ws-panel));
    filter:drop-shadow(0 3px 4px color-mix(in srgb,var(--tone) 10%,transparent));
    transition:fill 150ms,stroke 150ms;
  }
  html[data-workspace-view] svg .ws-node:is(:hover,:focus-visible,[data-focus-selected],[data-selected]) {
    filter:drop-shadow(0 4px 7px color-mix(in srgb,var(--tone) 24%,transparent));
  }
  .ws-node:is(:hover,:focus-visible,[data-focus-selected],[data-selected]) .ws-surface {
    fill:color-mix(in srgb,var(--tone) 10%,var(--ws-panel)); stroke:var(--tone);
  }
  .ws-node .ws-glyph { fill:color-mix(in srgb,var(--tone) 13%,var(--ws-panel)); }
  .ws-icon { fill:none; stroke:var(--tone); stroke-width:1.8; stroke-linejoin:round; stroke-linecap:round; }
  .ws-node .ws-title { fill:var(--ws-ink); font-weight:600; }
  .ws-node .ws-caption { fill:color-mix(in srgb,var(--tone) 82%,var(--ws-ink)); }
  .ws-group { fill:var(--ws-text-2); font-weight:500; }
  .ws-wire { fill:none; stroke:var(--ws-wire); stroke-width:1.7; stroke-linecap:round; stroke-linejoin:round; }
  .ws-predicate rect { fill:var(--ws-panel); stroke:color-mix(in srgb,var(--ws-wire) 40%,var(--ws-panel)); }
  .ws-predicate text { fill:var(--ws-ink); font-weight:500; }
  .ws-predicate:is(:hover,:focus-visible,[data-selected],[data-relationship-preview]) rect {
    stroke:var(--ws-accent); fill:color-mix(in srgb,var(--ws-accent) 10%,var(--ws-panel));
  }
  [data-motion=still] .ws-node .ws-surface { transition:none; }
`;

/** Dated neighbours are always aligned; same-day order is textual, not a time-of-day claim. */
function sequencePath([x1, y1], [x2, y2]) {
  if (x1 === x2) return `M${x1 + nodeWidth / 2} ${y1 + nodeHeight + 3} V${y2 - 3}`;
  const direction = Math.sign(x2 - x1);
  return `M${x1 + (direction > 0 ? nodeWidth : 0) + direction * 3} ${y1 + nodeHeight / 2} H${x2 + (direction < 0 ? nodeWidth : 0) - direction * 3}`;
}

/** Reuse Archify's native node, edge, theme and interaction runtime. */
export function workspaceDiagram(template, diagram, theme, reduced) {
  const doc = new DOMParser().parseFromString(template, "text/html");
  const svg = doc.querySelector(".diagram-container > svg");
  if (!svg?.querySelector("[data-node-id]")) throw new Error('invalidGraphTemplate');
  const { width, height, positions, groups, routes } = diagram.timeline
    ? eventLayout(diagram.nodes, diagram.narrow)
    : relationshipLayout(diagram.nodes, diagram.links, diagram.narrow, diagram.isolatedLabel);
  const pointById = new Map(diagram.nodes.map((node, index) => [node.id, positions[index]]));
  const make = (kind, attrs, wording) => {
    const element = doc.createElementNS(ns, kind);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
    if (wording) element.textContent = wording;
    return element;
  };
  doc.documentElement.dataset.theme = theme;
  doc.documentElement.dataset.workspaceView = "true";
  if (reduced) doc.documentElement.dataset.motion = "still";
  const policy = doc.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; form-action 'none'";
  doc.head.prepend(policy);
  for (const id of ["archify-source-evidence-data"]) doc.getElementById(id)?.remove();
  doc.title = diagram.title;
  // The viewer is a separate document. Bridge only named colour tokens, never annotation text or CSS from a model.
  const tokens = getComputedStyle(document.documentElement);
  for (const token of ["--bg", "--text", "--text-2", "--accent", "--stamp", "--amber-text",
    "--annotation-location", "--annotation-organization", "--annotation-person", "--annotation-negative"]) {
    const value = tokens.getPropertyValue(token).trim();
    if (CSS.supports("color", value)) doc.documentElement.style.setProperty("--ws" + token.slice(1), value);
  }
  const style = doc.createElement("style");
  style.textContent = `
    html[data-workspace-view] body { margin:0; padding:0; background:var(--ws-panel); overflow:hidden; }
    html[data-workspace-view] .container { display:block; padding:0; max-width:none; }
    html[data-workspace-view] :is(.toolbar, .header, .reader-rail, .rail-reveal, .focus-chip) { display:none !important; }
    html[data-workspace-view] .diagram-container {
      display:block; height:100dvh; min-height:0; margin:0; padding:0 0 60px;
      border:0; box-shadow:none; border-radius:12px;
    }
    html[data-workspace-view] .diagram-container > svg {
      width:100% !important; min-width:0 !important; max-width:none; height:100%;
    }
    html[data-workspace-view] .diagram-nav { bottom:12px; right:12px; translate:none; }
    html[data-workspace-view] .diagram-nav button { white-space:nowrap; }
    @media (max-width: 510px) {
      html[data-workspace-view] .diagram-nav {
        flex-wrap:nowrap; gap:0; justify-content:center; max-width:calc(100% - 8px); right:4px; padding:2px;
      }
      html[data-workspace-view] .diagram-nav button:not([data-view="reset"]) {
        min-width:clamp(30px,11vw,44px); padding-inline:0; width:clamp(30px,11vw,44px);
      }
      html[data-workspace-view] .diagram-nav :is(#btn-route-probe, #btn-semantic-lens, #btn-overview-map) {
        font-size:0; gap:0; justify-content:center;
      }
      html[data-workspace-view] .diagram-nav [data-view=reset] { min-width:46px; padding-inline:2px; }
    }
    body, button, [role=button] { cursor:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='28'%3E%3Cpath d='M3 2L8 23l4-8 8-3z' fill='%232563eb' stroke='white' stroke-width='1.5'/%3E%3C/svg%3E") 3 2, auto !important; }
    [data-workspace-edge] { cursor:inherit; }
    [data-workspace-edge]:focus-visible { outline:none; }
    ${workspaceStyles}
  `;
  doc.head.append(style);
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const heading = svg.querySelector("title");
  heading.textContent = diagram.title;
  svg.querySelector("desc").textContent = "来自当前文本的标注证据。";
  for (const child of [...svg.children]) {
    if (!["title", "desc", "defs", "style"].includes(child.localName)) child.remove();
  }
  svg.setAttribute("role", "group");
  const marker = make("marker", { id: "evidence-direction", markerWidth: 7, markerHeight: 7, refX: 6, refY: 3.5, orient: "auto" });
  marker.append(make("path", { d: "M0 0 L7 3.5 0 7 1.5 3.5Z", fill: "var(--ws-wire)" }));
  svg.querySelector("defs").append(marker);
  groups.forEach(({ x, y, label, count, sameDay, readingOrder }) => {
    svg.append(make("text", { x, y, "font-size": 13, class: "ws-group" }, label + "  ·  " + count));
    let offset = x + (Array.from(label).length + String(count).length) * 13 + 32;
    if (sameDay || readingOrder) {
      svg.append(make("path", { d: `M${offset} ${y - 5} h28`, class: "ws-wire", "stroke-dasharray": "4 5" }));
      svg.append(make("text", { x: offset + 36, y, "font-size": 12, class: "ws-group" }, readingOrder ? "按原文衔接" : "同日，按原文排列"));
      offset += 148;
    }
    if (offset < width - x) svg.append(make("path", {
      d: `M${offset} ${y - 5} H${width - x}`, stroke: "var(--ws-wire)", opacity: ".22",
    }));
  });

  const predicates = [];
  diagram.links.forEach((link, index) => {
    const attrs = { "data-edge-from": link.from, "data-edge-to": link.to,
      "data-edge-key": index, "data-edge-id": link.id, "data-edge-label": clean(link.label) };
    const route = routes?.get(link.id);
    const d = route?.path || sequencePath(pointById.get(link.from), pointById.get(link.to));
    const wire = make("g", { "data-graph-role": "automatic-crossover" });
    wire.append(make("path", { "data-graph-role": "automatic-crossover-underlay", d, fill: "none",
      stroke: "var(--ws-panel)", "stroke-width": 6, "pointer-events": "none" }));
    wire.append(make("path", { ...attrs, d, class: "ws-wire",
      ...(link.shared || link.sameDay || link.readingOrder ? { "stroke-dasharray": "4 5" } : { "marker-end": "url(#evidence-direction)" }) }));
    svg.append(wire);
    if (!route) return;
    const { x, y } = route;
    const hit = make("g", { ...attrs, "data-workspace-edge": link.id, tabindex: "0",
      role: "button", class: "ws-predicate", "aria-label": clean(link.title + "，" + link.label) });
    const suffix = link.count > 1 ? " ×" + link.count : "";
    const label = short(clean(link.caption ?? link.label), Math.max(2, 7 - Math.ceil(suffix.length * .6))) + suffix;
    const badge = Math.min(110, Math.max(52, 20 + Array.from(label).length * 13));
    hit.append(make("title", {}, link.title + " · " + link.label + suffix));
    hit.append(make("rect", { x: x - badge / 2, y: y - 13, width: badge, height: 26, rx: 8 }));
    hit.append(make("text", { x, y: y + 4.5, "text-anchor": "middle", "font-size": 13 }, label));
    predicates.push(hit);
  });

  diagram.nodes.forEach((node, index) => {
    const [x, y] = positions[index];
    const native = make("g", {
      id: "node-" + node.id, "data-node-id": node.id, "data-node-label": clean(node.label),
      "data-node-sublabel": clean(node.sublabel), "data-node-context": diagram.timeline ? "事件" : "实体",
      "data-node-kind": node.kind, "data-node-tag": clean(node.tag),
      "aria-label": clean(node.label + "，" + node.sublabel), tabindex: 0, role: "button",
      "aria-pressed": "false", class: "ws-node ws-" + node.tone,
    });
    native.append(make("title", {}, node.label + " · " + node.sublabel));
    native.append(make("rect", { x, y, width: nodeWidth, height: nodeHeight, rx: 12, class: "ws-surface",
      ...(node.dated === false ? { "stroke-dasharray": "5 3" } : {}) }));
    const icon = make("g", { transform: `translate(${x + 12} ${y + 16})`, "aria-hidden": "true" });
    if (node.glyph === "PERSON" || node.glyph === "TIME" || node.glyph === "UNKNOWN") {
      icon.append(make("circle", { cx: 16, cy: 16, r: 16, class: "ws-glyph" }));
    } else if (node.glyph === "ENDPOINT") {
      icon.append(make("path", { d: "M16 0 31 8V24L16 32 1 24V8Z", class: "ws-glyph" }));
    } else icon.append(make("rect", { width: 32, height: 32, rx: 9, class: "ws-glyph" }));
    icon.append(make("path", { d: glyphs[node.glyph] || glyphs.ENDPOINT, transform: "translate(4 4)", class: "ws-icon" }));
    native.append(icon);
    native.append(make("text", { x: x + 54, y: y + 28, class: "ws-title", "font-size": 15 }, short(clean(node.label), 8)));
    native.append(make("text", { x: x + 54, y: y + 48, class: "ws-caption", "font-size": 12 }, short(clean(node.sublabel).replace(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/u, "$1.$2.$3"), 10)));
    svg.append(native);
  });
  // Place badges above Archify's transparent edge rails, so the label itself is always clickable.
  svg.append(...predicates);
  return "<!doctype html>\n" + doc.documentElement.outerHTML;
}
