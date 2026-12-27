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

export {compareLayer,proposalDiff} from "../../agent/chatDiff.js";
