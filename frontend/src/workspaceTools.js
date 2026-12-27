import {myTurn} from "./assignment.js";

// Fixed same-origin reads only. Results are ephemeral counts, never forwarded to the model.
const summary=async read=>{
  const {documentCount,savedCount}=await read("/statistics");
  return [["未归档文本",documentCount],["已保存",savedCount],["尚未保存",documentCount-savedCount]];
};
const team=async read=>{
  const tasks=await read("/assignments");
  return [["待我处理",tasks.filter(myTurn).length],["待我验收",tasks.filter(t=>t.nextAction==="review").length],
    ["全团队已通过",tasks.filter(t=>t.state==="accepted").length]];
};
const queue=async read=>{
  const jobs=await read("/jobs");
  return [["排队中",jobs.filter(j=>j.state==="queued").length],["执行中",jobs.filter(j=>j.state==="running").length]];
};
const tools={dashboard:summary,statistics:summary,collaboration:team,jobs:queue};
export const canInspect=action=>Object.hasOwn(tools,action);
export async function inspectWorkspace(action,read){
  if(!canInspect(action))throw new Error("未知查询");
  const result=await tools[action](read);
  if(result.some(([,n])=>!Number.isSafeInteger(n)||n<0))throw new Error("查询结果不完整");
  return result;
}
