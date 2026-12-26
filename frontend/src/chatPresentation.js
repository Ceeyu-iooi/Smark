import {entityNames,labelNames} from "./api.js";

const labels={...entityNames,...labelNames};
const reverse=new Map(Object.entries(labels).map(([code,name])=>[name,code]));
export function tagCode(text){
  return Object.hasOwn(labels,text) ? text : reverse.get(text);
}
export const tagText=code=>Object.hasOwn(labels,code)?labels[code]:code;
const inlinePattern=new RegExp("(\\*\\*[^*\\n]+\\*\\*|\\x60[^\\x60\\n]+\\x60|\\b(?:"+Object.keys(labels).join("|")+")\\b)","g");
export function inlineParts(text){
  return text.split(inlinePattern).filter(Boolean).map(value=>{
    const bold=value.startsWith("**") && value.endsWith("**");
    const code=value.startsWith("\x60") && value.endsWith("\x60");
    const content=bold?value.slice(2,-2):code?value.slice(1,-1):value;
    return {content,tag:content==="X"||code?undefined:tagCode(content),bold,code};
  });
}
function cells(line){return line.trim().replace(/^\||\|$/g,"").split("|").map(cell=>cell.trim());}

// Restricted Markdown subset, rendered exclusively as text nodes, even inside tables.
export function blocks(text){
  const lines=text.split(/\r?\n/), rows=[];
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trim();
    if(!line)continue;
    if(line.startsWith("\x60\x60\x60")){
      const code=[];
      while(++i<lines.length&&!lines[i].trim().startsWith("\x60\x60\x60"))code.push(lines[i]);
      rows.push({code:code.join("\n")});
    }else if(line.includes("|") && lines[i+1]?.includes("|") && cells(lines[i+1]).every(c=>/^:?-{2,}:?$/.test(c))){
      const table=[cells(line)];
      i++;
      while(lines[i+1]?.includes("|"))table.push(cells(lines[++i]));
      rows.push({table});
    }else{
      const heading=/^#{1,6}\s+/.test(line);
      const list=/^([-*+]|\d+[.、])\s+/.exec(line);
      rows.push({heading,marker:list?.[1],text:line.replace(/^#{1,6}\s+|^([-*+]|\d+[.、])\s+/,"")});
    }
  }
  return rows;
}

const roles={subject:"主体",object:"客体",time:"时间",location:"地点",cause:"起因",result:"结果"};
const reference=item=>typeof item==="string"?item:item.itemText+(Array.isArray(item.occurrences)&&item.occurrences.length?" · 第 "+item.occurrences.map(i=>i+1).join("、")+" 处":"");
function describe(item,task){
  if(task==="errors")return [item.suggestion,item.explanation].filter(Boolean).join(" · ");
  if(task!=="relations"&&task!=="events")return "";
  return [item.subject&&reference(item.subject),item.object&&reference(item.object),
    ...Object.entries(task==="events"?item.roles||{}:{}).filter(([,entries])=>Array.isArray(entries)).map(([role,entries])=>roles[role]+" "+entries.map(reference).join("、")),
    item.suggestion,item.explanation].filter(Boolean).join(" · ");
}

/** Pair equal items first so nested labels at the same occurrence don't hide removals. */
export function compareLayer(task,items,layers){
  const previous=layers[task]||[];
  function entries(raw){
    return raw.map((item,index)=>{
      const word=task==="pos"?layers.segmentation?.[item.tokenIndex]?.itemText:item.itemText;
      const position=task==="pos"||task==="segmentation"?"第 "+(index+1)+" 词":
        task==="paragraphs"?"第 "+(index+1)+" 段":task==="keywords"?"排名 "+(index+1):"第 "+((item.occurrence??0)+1)+" 处";
      return {word,position,label:item.label,note:describe(item,task)};
    });
  }
  const old=entries(previous);
  const group=(rows,key)=>{
    const map=new Map();
    for(const row of rows){
      const id=key(row);
      if(!map.has(id))map.set(id,[]);
      map.get(id).push(row);
    }
    return map;
  };
  const same=group(old,JSON.stringify);
  const matched=new Set();
  const changed=entries(items).filter(row=>{
    const match=same.get(JSON.stringify(row))?.pop();
    if(match)matched.add(match);
    return !match;
  });
  const key=row=>JSON.stringify([row.word,row.position]);
  const left=group(old.filter(row=>!matched.has(row)),key);
  const edits=changed.map(after=>{
    const before=left.get(key(after))?.pop();
    if(before)matched.add(before);
    return {before,after};
  });
  return edits.concat(old.filter(row=>!matched.has(row)).map(before=>({before})));
}
