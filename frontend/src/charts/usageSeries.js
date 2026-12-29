/** Keep the backend's Beijing calendar, latest bounded window and unknown values. */
export function dailyUsageRows(series, metric, range, now = new Date(), from = "") {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const end = Math.floor(Date.parse(today + "T00:00:00Z") / 86400000);
  const data = new Map(series.map((row) => [row.date, row]));
  const dates = series
    .map((row) => Math.floor(Date.parse(row.date + "T00:00:00Z") / 86400000))
    .filter(Number.isFinite);
  const lower = from ? Math.floor((Date.parse(from)+28800000)/86400000) : -Infinity;
  const first = Math.max(lower, range
    ? end - range + 1
    : Math.max(end - 365, (from ? lower : Math.min(end, ...dates))));
  return Array.from({ length: Math.min(366, end - first + 1) }, (_, index) => {
    const date = new Date((first + index) * 86400000)
      .toISOString()
      .slice(0, 10);
    const row = data.get(date);
    const total = !row
      ? 0
      : metric === "rate"
        ? row.measuredInput > 0 ? 100 * row.measuredHits / row.measuredInput : row.remoteCalls === 0 ? 0 : row.promptTokens > 0 && row.cachedTokens != null
          ? (row.cachedTokens / row.promptTokens) * 100
          : null
        : metric === "calls"
          ? (row.remoteCalls ?? null)
          : row.knownTokens != null ? row.knownTokens
          : row.promptTokens != null && row.completionTokens != null
            ? row.promptTokens + row.completionTokens
            : null;
    return { date, total };
  });
}
