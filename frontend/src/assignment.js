// Assignment labels describe the handoff. Saving and automated jobs keep their own vocabulary.
export const handoff = Object.freeze({assigned:"已分配", submitted:"待验收", returned:"待修改", accepted:"已通过"});
// A claim and a dispatch reach the same handoff state but are different actions.
const activityActions = Object.freeze({assigned:"派发", submitted:"提交", returned:"退回", accepted:"通过"});
export function activityAction(event) {
  return event.toState === "assigned" && event.autoClaim === true ? "自动认领" : activityActions[event.toState] ?? "";
}
export const myTurn = task => !task.archived && (task.participation === "assignee" || ["annotate","submit","review"].includes(task.nextAction));
export function taskScope(task, scope, userId) {
  switch(scope) {
    case "todo": return !task.archived && (task.assigneeId === userId || task.nextAction === "review");
    case "mine": return [task.assigneeId,task.reviewerId].includes(userId);
    case "team": return true;
    default: return false;
  }
}

export const canSubmit = task => !task.archived && task.nextAction === "submit" && !!task.currentSnapshotId;
export const annotationLabels = Object.freeze({pending:"待标注", candidate:"待候选保存", saved:"已保存"});
export const annotationState = task => task.annotationState ?? (task.currentSnapshotId ? "saved" : "pending");
export const matchesStatus = (task, status) => !status || task.state === status || annotationState(task) === status;

// Prefer the configured admin account, never the person submitting the work.
export function defaultReviewer(members, assigneeId) {
  const available = members.filter(m => m.id !== assigneeId && m.active !== false);
  return (available.find(m=>m.username==="admin" && m.role==="admin") ??
    available.find(m=>m.role==="admin") ?? available[0])?.id ?? "";
}

// A selection is bound to the displayed snapshot and row version, not just the task ID.
export const submitTicket = task => ({id:task.id, rowVersion:task.rowVersion, expectedSnapshotId:task.currentSnapshotId});
export function validTickets(tickets, visible) {
  const candidates = new Map(visible.filter(canSubmit).map(task=>[task.id, task]));
  return tickets.filter(ticket => {
    const task = candidates.get(ticket.id);
    return task && task.rowVersion === ticket.rowVersion && task.currentSnapshotId === ticket.expectedSnapshotId;
  });
}
