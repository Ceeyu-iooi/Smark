/** Negative results take precedence when legacy publishers send a textual notice. */
export function notificationTone(message) {
  if (/失败|未能|未完成|未提交|出错|错误|异常|中断|无法|不成功/.test(message)) return "error";
  if (/请先|请选择|尚未|不能|不可|不支持|没有权限|不足|已存在|已过期/.test(message)) return "warning";
  if (/成功|已(?:完成|保存|创建|更新|移除|删除|恢复|分配|提交|复制|添加|登录|退出|同步|导出|导入|切换)|(?:导出|导入|加载|移除|操作|修改)完成/.test(message)) return "success";
  return "info";
}
