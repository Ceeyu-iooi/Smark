// Shared by the composer and agent. Only exact data commands may skip cloud consent.
export function localCommand(message){
  const command=message.replace(/[\s。！!，,]/g,"");
  if(/^(?:请|帮我|请帮我)?(?:导出|下载)(?:当前|本文|这篇|文本|的|全部|所有|标注|结果|分词|词性|命名实体|实体|事件|关系|语义|关键词|情感|意图|错误|段落|分段|为|成)*json(?:文件)?$/i.test(command))return "file";
  if(/^(?:请|帮我|请帮我)?(?:展示|绘制|查看|画出|画|生成|显示)(?:一下)?(?:当前|本文|这篇|文本|的|事件|实体)*(?:关系图谱?|事件图|图谱)$/.test(command))return "graph";
  if(/^(?:请|帮我|请帮我)?(?:查看|显示|展示|列出)(?:当前|本文|这篇|文本|的|已有)*(?:语义|情感|意图|语义和情感|语义与情感)(?:标注|图层|标签|结果)+$/.test(command))return "meaning";
  return null;
}
