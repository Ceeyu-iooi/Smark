import {appGuide} from "./appGuide.js";
import {localCommand,requestedLayers,wantsReview} from "./chatCommands.js";
import {taskTypes} from "./contract.js";

function shortText(value){
  const points=Array.from(value||"");
  return points.length>180 ? points.slice(0,180).join("")+"…" : value;
}
const fields = {
  segmentation:/分词/, pos:/词性|\bpos\b/i, ner:/实体|\bner\b/i, keywords:/关键词/,
  events:/事件/, relations:/关系/, semantic:/语义/, sentiment:/情感/, intent:/意图/,
  errors:/错误|错字/, paragraphs:/段落|分段/
};

// Only a finite set of views can be requested. Never execute model markup or model-supplied URLs.
export function chatView(message,layers,revisionId) {
  const command=localCommand(message);
  if(command==="guide")return appGuide(message);
  if(command==="layers"){
    const groups=requestedLayers(message).map(key=>{
      const rows=layers[key]||[];
      return {key,total:rows.length,rows:rows.slice(0,150).map((row,i)=>({
        itemText:shortText(key==="pos"?layers.segmentation?.[row.tokenIndex??i]?.itemText:row.itemText),
        label:row.label,occurrence:row.occurrence,
        ...(key==="relations"?{source:row.subject?.itemText,target:row.object?.itemText}:{}),
        ...(key==="events"?{roles:row.roles}:{}),
        ...(key==="errors"?{suggestion:row.suggestion}:{})
      }))};
    });
    return {kind:"layers",groups};
  }
  if(wantsReview(message))return;
  const names=taskTypes.filter(name=>Array.isArray(layers[name]));
  if (/json/i.test(message)&&/下载|导出|生成文件|打包/.test(message)){
    let selected=taskTypes.filter(key=>fields[key]?.test(message));
    if(!selected.length||/全部|所有/.test(message))selected=names;
    if(selected.includes("pos")&&!selected.includes("segmentation"))selected.unshift("segmentation");
    const items=Object.fromEntries(selected.filter(key=>names.includes(key)).map(key=>[key,layers[key]]));
    return {kind:"file",revisionId,layers:items};
  }
  if(/关系图|事件图|图谱|(?:画|绘制|可视化).*(?:事件|关系)/.test(message)){
    return {kind:"graph",events:names.includes("events")?layers.events:[],
      relations:names.includes("relations")?layers.relations:[]};
  }
  if(/主旨|语义|主题|情感|意图|概括|大意/.test(message)){
    const direct=localCommand(message)==="meaning";
    const groups=["semantic","intent","sentiment"].filter(key=>(!direct||fields[key].test(message))&&names.includes(key)&&layers[key].length)
      .map(key=>({key,total:layers[key].length,rows:layers[key].slice(0,12).map(({itemText,label})=>({itemText:shortText(itemText),label}))}));
    if(groups.length||direct)return {kind:"meaning",groups};
  }
}

// Avoid billable generation for direct, deterministic operations on the attached snapshot.
export function localViewAnswer(message,view){
  const command=localCommand(message);
  if(command==="guide")return {local:true,view,reply:"以下是 Smark 中的操作与实现。"};
  if(command==="layers")return {local:true,view,reply:"已读取当前标注。"};
  if(view?.kind==="file"&&command==="file")
    return {local:true,view,reply:Object.keys(view.layers).length?"已整理提问时的标注。":"当前没有可导出的标注。"};
  if(view?.kind==="meaning"&&command==="meaning")
    return {local:true,view,reply:view.groups.length?"以下片段来自提问时的标注。":"当前没有对应的标注。"};
  if(view?.kind==="graph"&&command==="graph")
    return {local:true,view,reply:view.events.length||view.relations.length?"按提问时的标注绘制。":"还没有事件或关系标注。"};
}
