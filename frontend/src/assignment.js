// Assignment labels describe the handoff. Saving and automated jobs keep their own vocabulary.
export const handoff = Object.freeze({assigned:"待标注", submitted:"待验收", returned:"待修改", accepted:"已通过"});
export const myTurn = task => ["annotate","submit","review","restore"].includes(task.nextAction);
export function taskScope(task, scope, userId) {
  switch(scope) {
    case "todo": return myTurn(task);
    case "mine": return [task.assigneeId,task.reviewerId].includes(userId);
    case "team": return true;
    default: return false;
  }
}
