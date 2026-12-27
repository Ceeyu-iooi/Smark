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

// Persist only a bounded, read-only comparison. Save still requires the latest full baseline.
export function proposalDiff(proposal,layers) {
  return [proposal,...proposal.additional||[]].flatMap(({task,items})=>
    compareLayer(task,items,layers).map(delta=>({...delta,task})));
}
