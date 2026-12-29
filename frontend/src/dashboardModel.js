import { entityNames, taskNames } from "./api.js";

/** Derive dashboard values from the same server snapshot shown elsewhere. */
export function layerEntries(statistics) {
  return Object.entries(statistics?.itemCounts || {})
    .filter(([key, count]) => key !== "segmentation" && count > 0);
}

/** Distinct documents; never add saved and candidate totals independently. */
export function annotationCoverage(statistics, fallbackTotal = 0) {
  const total = Math.max(0, Number(statistics?.documentCount ?? fallbackTotal) || 0);
  const annotated = Math.min(total, Math.max(0, Number(statistics?.annotatedCount ?? statistics?.savedCount) || 0));
  return { total, annotated, pending: total - annotated, ratio: total ? annotated / total : null };
}

/** Saved snapshots arrive newest first. Empty NER results are valid, but have no entity composition. */
export function entityRowsWithValues(recent = []) {
  return recent.map(row => Object.fromEntries(
    Object.entries(row || {}).filter(([, count]) => Number.isFinite(count) && count > 0)
  )).filter(row => Object.keys(row).length);
}

/** Only offer windows that result in genuinely different sets. Zero denotes the entire list. */
export function entityWindows(count) {
  return [...[1, 5, 10, 20, 50, 100].filter(n => n < count && (n !== 1 || count <= 5)), 0];
}

export function dashboardModel(documents = [], jobs = [], statistics = null) {
  const active = documents.filter((item) => !item.archived);
  const rows = layerEntries(statistics)
    .map(([key, value]) => ({ key, name: taskNames[key] || key, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);
  const entities = Object.entries(statistics?.entityLabels || {})
    .map(([key, value]) => ({ key, name: entityNames[key] || key, value }))
    .sort((a, b) => b.value - a.value);
  return {
    activeCount: statistics?.documentCount ?? active.length,
    annotation: annotationCoverage(statistics, active.length),
    recent: active.slice(0, 4),
    savedCount: statistics?.savedCount ?? 0,
    running: jobs.filter((job) => ["queued", "running"].includes(job.state)).length,
    failed: jobs.filter((job) => ["failed", "partialFailure", "interrupted"].includes(job.state)).length,
    rows,
    maximum: Math.max(1, ...rows.map((item) => item.value)),
    entities,
    entityTotal: entities.reduce((sum, item) => sum + item.value, 0),
  };
}
