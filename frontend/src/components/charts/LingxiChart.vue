<script setup>
/** Lifecycle adapter around Lingxi's original interactive chart controller. */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import "../../charts/lingxi/usage-charts.js";
import "../../charts/lingxi/activity-skyline3d.js";
import { tooltipMarkup, positionTooltip } from "../../charts/lingxi/host.js";
const props = defineProps({
  rows: { type: Array, default: () => [] },
  groups: { type: Array, default: () => [] },
  type: { type: String, default: "line" },
  title: { type: String, default: "统计图" },
  legendLabel: { type: String, default: "" },
  unit: { type: String, default: "条" },
});
const host = ref(null),
  error = ref("");
let controller,
  resize,
  theme,
  disposed = false,
  frame;
const known = computed(() =>
  props.rows.filter((row) => Number.isFinite(row.total)),
);
function dispose() {
  cancelAnimationFrame(frame);
  resize?.disconnect();
  controller?.destroy();
  controller = null;
  if (host.value) window.usageCharts.dispose(host.value);
}
async function draw() {
  await nextTick();
  if (disposed || !host.value) return;
  dispose();
  error.value = "";
  try {
    const root = host.value,
      charts = window.usageCharts;
    root.replaceChildren();
    if (props.type === "skyline") {
      const tooltip = document.createElement("div");
      tooltip.className = "usage-tooltip";
      tooltip.hidden = true;
      controller = window.TokenMonitorActivitySkyline3D.createSkylineController(
        root,
        {
          onHover: (hit) => {
            if (!hit) {
              tooltip.hidden = true;
              return;
            }
            const row = hit.cell.original;
            tooltip.innerHTML = tooltipMarkup(
              `${row.date}\n${row.excluded ? "筛选范围外" : row.total == null ? "未提供" : row.total.toLocaleString() + " " + props.unit}`,
            );
            tooltip.hidden = false;
            positionTooltip(
              tooltip,
              hit.anchorRect.left,
              hit.anchorRect.top,
              12,
            );
          },
          onInteract: () => {
            tooltip.hidden = true;
          },
        },
      );
      root.append(tooltip);
      const canvas = root.querySelector("canvas");
      canvas.removeAttribute("aria-labelledby");
      canvas.removeAttribute("aria-describedby");
      canvas.setAttribute(
        "aria-label",
        `${props.title}，方向键旋转，Shift 方向键平移，加减缩放，0 重置`,
      );
      const max = Math.max(1, ...known.value.map((row) => row.total));
      const pad =
        (new Date(props.rows[0]?.date + "T00:00:00Z").getUTCDay() + 6) % 7 || 0;
      controller.setData({
        cells: props.rows.map((row, index) => ({
          date: row.date,
          col: Math.floor((index + pad) / 7),
          row: (index + pad) % 7,
          cost: Math.max(0, row.total || 0),
          color: getComputedStyle(document.documentElement).getPropertyValue(
            "--accent",
          ),
          intensity: row.total == null ? 0 : Math.ceil((row.total / max) * 4),
          original: row,
        })),
        monthLabels: props.rows.flatMap((row, index) =>
          index === 0 || row.date.endsWith("-01")
            ? [
                {
                  col: Math.floor((index + pad) / 7),
                  label: row.date.slice(0, 7),
                },
              ]
            : [],
        ),
        monthLabel: (row) => row.label,
        axisLabel: props.unit,
        valueLabel: (value) => Math.round(value).toLocaleString(),
        weeks: Math.ceil((props.rows.length + pad) / 7),
        metric: "cost",
        reducedMotion:
          document.documentElement.dataset.motion === "reduced" ||
          matchMedia("(prefers-reduced-motion:reduce)").matches,
        animateEntry: false,
      });
      resize = new ResizeObserver(() => controller?.resize());
      resize.observe(root);
    } else if (props.type === "heatmap") {
      const map = document.createElement("div");
      map.className = "usage-heatmap";
      map.setAttribute("aria-label", props.title);
      const max = Math.max(1, ...known.value.map((row) => row.total));
      for (const row of props.rows) {
        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = "usage-cell";
        const label = `${row.date}：${row.excluded ? "筛选范围外" : row.total == null ? "未提供" : row.total.toLocaleString() + " " + props.unit}`;
        cell.setAttribute("aria-label", label);
        cell.dataset.heatLabel = label;
        cell.style.background =
          row.total == null
            ? "var(--bg-muted)"
            : `color-mix(in srgb,var(--accent) ${Math.max(12, (row.total / max) * 100)}%,var(--bg-muted))`;
        map.append(cell);
      }
      root.append(map);
      charts.mount(root);
    } else {
      // The upstream template builders escape strings; only their output enters this isolated chart root.
      root.innerHTML =
        props.type === "donut"
          ? charts.donut(props.groups)
          : charts.trend(
              props.rows.map((row) => ({
                ...row,
                models: row.models || [
                  { model: props.title, total: row.total },
                ],
              })),
              props.title,
              props.type,
              props.groups,
            );
      const isDated = props.rows.every((row) =>
        /^\d{4}-\d{2}-\d{2}$/.test(row.date),
      );
      root
        .querySelectorAll(".usage-plot,.usage-interactive-pie")
        .forEach((node) => {
          node.dataset.unit = ` ${props.unit}`;
          node.dataset.axisLabel = props.unit;
          node.dataset.xAxisLabel = isDated ? "日期" : "类别";
        });
      charts.mount(root);
      if (!isDated) {
        root
          .querySelector(".usage-trend")
          ?.setAttribute(
            "aria-label",
            `${props.title}，左右方向键查看各项分布`,
          );
      }
      root
        .querySelector(".usage-donut svg")
        ?.setAttribute("aria-label", props.title);
      const pie = root.querySelector(".usage-interactive-pie");
      if (pie) {
        const legend = pie.querySelector(".usage-legend");
        if (legend && props.legendLabel) {
          legend.setAttribute("role", "region");
          legend.setAttribute("aria-label", props.legendLabel);
        }
        const groups = JSON.parse(pie.dataset.models || "[]");
        pie.querySelectorAll("[data-pie-index]").forEach((mark) => {
          const row = groups[Number(mark.dataset.pieIndex)];
          if (row)
            mark.setAttribute(
              "aria-label",
              `${row.model}，${row.total} ${props.unit}`,
            );
        });
      }
    }
  } catch {
    error.value = "图表暂时无法绘制，可切换视图后重试";
  }
}
watch(() => [props.rows, props.groups, props.type, props.legendLabel], draw, { deep: true });
onMounted(() => {
  draw();
  theme = new MutationObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  });
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-motion", "data-material"],
  });
});
onUnmounted(() => {
  disposed = true;
  theme?.disconnect();
  dispose();
});
</script>
<template>
  <div class="lingxi-chart" :class="{ 'lingxi-skyline': type === 'skyline' }">
    <div ref="host" class="lingxi-chart-host" :aria-label="title"></div>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="type === 'skyline'" class="caption muted">
      拖拽旋转 · Shift 拖拽平移 · 滚轮缩放 · 0 重置
    </p>
  </div>
</template>
