/** Smark host adapter: escape every data string before the upstream chart inserts markup. */
const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
export function tooltipMarkup(value) {
  if (typeof value === "string")
    return value
      .split("\n")
      .map((line) => `<div>${escape(line)}</div>`)
      .join("");
  return `<strong>${escape(value.primary)}</strong><div>${escape(value.date)}</div>${(value.rows || []).map((row) => `<div class="usage-tooltip-row"><span>${escape(row.label)}</span><b>${escape(row.value)}</b></div>`).join("")}`;
}
export function positionTooltip(tip, x, y, gap) {
  const bounds = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(x + gap, innerWidth - bounds.width - 8))}px`;
  tip.style.top = `${Math.max(8, Math.min(y + gap, innerHeight - bounds.height - 8))}px`;
}
