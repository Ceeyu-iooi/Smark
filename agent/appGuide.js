// Stable IDs are the complete navigation capability set. No provider-supplied paths or code.
export const actions={
  dashboard:"回到总览",library:"打开文本库",statistics:"查看统计",jobs:"查看标注队列",
  collaboration:"查看团队进度",model:"配置模型",usage:"查看调用记录",appearance:"外观设置",
  shortcuts:"查看快捷键",developer:"打开开发者中心",erd:"查看数据库图"
};

const topics=[
  [/登录|登陆|账号|密码|权限|用户管理/,"账号与权限","管理员管理账号并分配任务。普通成员可以编辑共享文本，只有指定标注员能提交，指定验收员能验收。初始密码通过本机终端查阅，请勿把密码发送给助手。",["登录","查看分工","按角色操作"],"collaboration"],
  [/待办|我的任务|哪些任务|待我处理|轮到我/,"待我处理","根据本次登录的身份和每项任务的下一步，区分待标注、需修改和待验收。",["团队进度","待我处理"],"collaboration"],
  [/多少篇|文本总数|保存率|多少份|多少文本/,"文本与快照","总览只计算未归档文本。保存率表示当前修订已有快照的文本占比。",["总览","快照保存率"],"dashboard"],
  [/开发者中心|开发者页面/,"开发者中心","查阅架构、设计规范、版本变化与数据库模型。",["设置","开发者中心"],"developer"],
  [/总览|首页/,"工作空间总览","总览展示文本快照、队列、图层分布及团队动态。",["总览","标注图层"],"dashboard"],
  [/数据库|数据表|表结构|mysql|ER图|持久化/i,"数据库与版本","MySQL 8.4 通过 JDBC 持久化。textDocument 指向当前修订和快照，历史修订仍可追溯。",["textDocument","textRevision","annotationSnapshot"],"erd"],
  [/后端|服务端|接口|spring|java\b|api(?!\s*key)/i,"后端请求","Java 21 与 Spring Boot 接收请求，服务层检查当前账号、修订和版本。保存遇到 409 时，先保留草稿并重新读取最新版本。",["Controller","Service","Repository"],"developer"],
  [/前端|界面架构|vue|bootstrap/i,"前端工作区","Vue 3 和 Bootstrap 5 组织视图。中间是原文，右侧按图层索引。切换标签不会改动原文。",["文本库","标注工作区","快照对比"],"library"],
  [/缓存|用量|费用|调用记录|日志/,"模型用量","选择日期和供应商，展开调用详情。缓存率按有效回执的命中量之和除以输入量之和计算。未上报与零命中分开显示。",["选择日期","筛选模型","展开详情"],"usage"],
  [/密钥|供应商|配置模型|模型设置|api\s*key|切换模型/i,"配置模型","在模型设置中选择供应商和模型，保存后再调用。发送前请确认原文有权外发，密钥只在设置页填写。",["设置","模型","保存配置"],"model"],
  [/协作|派发|分配|验收|角色权限|用户管理|成员进度|任务管理|退回/,"团队协作","管理员派发任务，指定标注员保存并提交快照。验收员核对固定版本，退回后需另存新快照才能再提交。",["派发","提交快照","验收或退回"],"collaboration"],
  [/队列|自动标注|批量标注|重试任务/,"自动标注","在文本库选择文本和图层后发起标注。队列显示执行状态，完成后查看候选，确认保存才会更新快照。",["选择文本","运行任务","核对候选"],"jobs"],
  [/架构|智能体|智能助手|agent|如何工作|工作原理|技术栈/i,"智能体与应用","Spring Boot 调用本地 Node.js 智能体。直接查看图层可在本地完成，模型核查需要授权。候选按原词、位置与标签校验后才能保存。",["Vue","Spring Boot","Node.js","校验结果"],"developer"],
  [/统计|桑基|桑吉/,"标注统计","统计读取未归档文本当前修订的保存快照。未保存的候选和旧修订不计入。",["保存快照","汇总图层","查看分布"],"statistics"],
  [/导入|上传|新建文本|文本库|回收站/,"文本库","支持 CSV、TXT、Markdown、DOCX 和带文字层的 PDF。导入后打开文本开始标注，归档文本可在回收站恢复。",["新建或导入","选择文本","打开标注"],"library"],
  [/导出|下载|JSON/i,"导出标注","打开文本并选择要导出的版本。JSON 编辑器只修改下载副本。对话中输入“导出标注 JSON”可直接下载本轮附件。",["打开文本","选择版本","下载 JSON"],"library"],
  [/主题|外观|动画|动效|深色/,"界面外观","可在外观设置调整主题和动效，减少动效不会影响任务结果。",["设置","外观"],"appearance"],
  [/快捷键|键盘/,"键盘操作","打开设置中的快捷键列表，查看当前可用的键盘操作。",["设置","快捷键"],"shortcuts"],
  [/修订|快照|人工标注|手动标注|如何标注|怎么标注|图层/,"人工标注","打开文本后选中原文，再添加标注或修改已有标签。修改分词后需重新检查词性，确认后保存快照。",["选中文字","选择图层","保存快照"],"library"]
];
const overview=["Smark 使用指南","从文本库打开或导入文本，选择人工或自动标注。保存快照后可以对比版本、导出结果，或提交团队验收。",["文本库","标注","保存","验收"],"library"];
const appAnchor=/smark|semanote|本项目|这个项目|本系统|本应用|这个软件|这个应用|工作台|工作区|平台|界面/i;
const appSpecific=/你能做什么|功能介绍|使用指南|软件功能|开发者中心|开发者页面|团队协作|模型设置|配置模型|调用记录|用户管理|任务管理|待办|我的任务|哪些任务|待我处理|轮到我|多少篇|文本总数|保存率|多少份|多少文本|文本库|回收站|标注队列|自动标注|批量标注|人工标注|手动标注|标注统计|统计概览|外观设置|快捷键|如何标注|怎么标注|怎么用|带我去/;
const nonGuideIntent=/写一段|写一个|写个|代码示例|帮我写|优化.*索引|怎么写|如何写|原文里|本文中|文章里|文中提到|哪里提到|在哪提到/i;
const projectTechTopics=new Set(["数据库与版本","后端请求","前端工作区","账号与权限","标注统计","导出标注"]);
export function appGuide(message){
  const anchored=appAnchor.test(message);
  if(!anchored && nonGuideIntent.test(message))return;
  if(!anchored && !appSpecific.test(message))return;
  const cards=topics
    .filter(([pattern,title])=>pattern.test(message)&&(anchored||!projectTechTopics.has(title)||appSpecific.test(message)&&!/数据库|mysql|spring|java|vue|bootstrap|api/i.test(message)))
    .map(([,title,body,steps,action])=>({title,body,steps,action}));
  if(!cards.length){
    if(!/smark|semanote|本项目|本系统|这个软件|这个应用|你能做什么|功能介绍|使用指南/i.test(message))return;
    const [title,body,steps,action]=overview;
    cards.push({title,body,steps,action});
  }
  return {kind:"guide",cards:cards.slice(0,5)};
}
export const appContext=topics.map(([,title,body])=>title+"："+body).join("\n");
