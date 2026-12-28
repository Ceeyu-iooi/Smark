const counts = ["assigned", "completed", "unassigned", "total", "members"];

// Counts describe active documents, not assignment events or member participation.
export function readTeamSummary(value) {
  const fields = value?.unresolved === undefined ? counts : [...counts, "unresolved"];
  if (!fields.every(key => Number.isSafeInteger(value?.[key]) && value[key] >= 0)
      || value.completed > value.assigned || value.assigned + value.unassigned + (value.unresolved ?? 0) !== value.total)
    throw new TypeError("团队统计暂不可用");
  return Object.fromEntries(fields.map(key => [key,value[key]]));
}
export function completionPercent(summary) {
  return summary?.assigned ? Math.round(summary.completed / summary.assigned * 100) : null;
}
export function adminFirst(members) {
  return [...members.filter(member=>member.role === "admin"),...members.filter(member=>member.role !== "admin")];
}
