import {appGuide} from "./appGuide.js";

const aliases={
  segmentation:/分词|切词/,keywords:/关键词|关键字/,pos:/词性|词类|\bpos\b/i,ner:/命名实体|实体(?!关系)|\bner\b/i,
  paragraphs:/分段|段落/,events:/事件/,relations:/关系/,sentiment:/情感|情绪/,intent:/意图/,semantic:/语义/,errors:/错误(?:标注|层|图层|标签)|错字|错别字|(?:核查|查看|检查)错误$/
};
export function requestedLayers(message){
  const keys=Object.keys(aliases);
  const excluded=new Set();
  const remainder=message.replace(/(?:跳过|排除|不包括|除了)([^，,。！？!?;；\n]*?)(?=(?:以外|之外|外)?(?:只|仅|再)?(?:核查|核对|检查|校对|查看|显示|列出|展示)|以外|之外|[，,。！？!?;；\n]|$)/g,(_,clause)=>{
    for(const key of keys)if(aliases[key].test(clause))excluded.add(key);
    return " ";
  });
  if(excluded.size){
    const included=keys.filter(task=>!excluded.has(task)&&aliases[task].test(remainder));
    if(included.length)return included;
    return keys.filter(key=>!excluded.has(key));
  }
  if(/(?:所有|全部|各个|全部的|十一|11)(?:个|的)?(?:标注|图层|层)/.test(message))return keys;
  return keys.filter(task=>aliases[task].test(message));
}
export function wantsReview(message){
  return !/(?:如何|怎么|在哪).{0,5}(?:修改|更改|核查|编辑)|不要修改.*只|只(?:读|查看)/.test(message) &&
    /校对|校正|核查|核对|排查|纠错|纠正|检查|改签|更正|勘误|修正|修复|错标|漏标|改成|改为|修改|更改|改一下|标错|标得对|有没.*错|查错|审核|调整.{0,6}(?:标签|标注)/.test(message);
}
// Shared by the composer and agent. Only exact data commands may skip cloud consent.
export function localCommand(message){
  const command=message.replace(/[\s。！!，,]/g,"");
  if(/^(?:请|帮我|请帮我)?(?:导出|下载)(?:当前|本文|这篇|文本|的|全部|所有|标注|结果|分词|词性|命名实体|实体|事件|关系|语义|关键词|情感|意图|错误|段落|分段|为|成)*json(?:文件)?$/i.test(command))return "file";
  if(/^(?:请|帮我|请帮我)?(?:展示|绘制|查看|画出|画|生成|显示)(?:一下)?(?:当前|本文|这篇|文本|的|事件|实体)*(?:关系图谱?|事件图|图谱)$/.test(command))return "graph";
  if(/^(?:请|帮我|请帮我)?(?:查看|显示|展示|列出)(?:当前|本文|这篇|文本|的|已有)*(?:语义|情感|意图|语义和情感|语义与情感)(?:标注|图层|标签|结果)+$/.test(command))return "meaning";
  if(wantsReview(command))return null;
  const remaining=command.replace(/请|帮我|给我|我想|能否|能不能|可以|麻烦|让我|查看|显示|展示|列出|看看|看下|看|调出|呈现|查询|查一下|一下|当前|本文|原文|这篇|这段|文本|文章|十一|11|各个|个|的|所有|全部|已有|图层|层|和|与|及|、|中|分词|切词|词性|词类|命名实体|实体|事件|关系|语义|关键词|关键字|意图|段落|分段|情感|情绪|错误|错别字|错字|pos|ner|标注|结果|标签|有哪些|吧|吗|[？?]/gi,"");
  if(!remaining&&requestedLayers(command).length)return "layers";
  if(appGuide(message))return "guide";
  return null;
}
