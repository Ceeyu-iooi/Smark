import {isSpace,parseSourceBlocks,widthOf} from "./localSemanticBlocks.js";

const han="一二三四五六七八九",stem="甲乙丙丁戊己庚辛壬癸",roman="ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫ";
const depthLimit=12;
const topicMark=/^(?:第[一二三四五六七八九十百零〇\d]{1,5}(?:[章节篇]|部分)[ \t、:：.]+|#{1,6}\s+|【(?:标题|主题|议题|主旨|题目)】\s*|(?:主题|标题|议题|主旨|题目)[：:]\s*)/u;
const frameCue=/^[\p{L}][\p{L}\p{N} ·、（）()—\-]{0,36}(?:安排|分工|清单|纲要|提纲|步骤|计划|流程|规程|事项|要求|规范|议程|要点|明细|方案|工序|规则|说明如下|包括以下|内容如下|操作如下|检查项目|任务)(?:如下)?[:：]?$/u;
// Short nominal category cannot be a topic by itself; the existing frame
// still requires immediate, consecutive peers aligned with the source label.
const categoryFrame=/^[\p{Script=Han}]{2,18}(?:耗材|条目|栏目|材料|工位|区域|类别|对象|样本)[：:]$/u;
const weakOrLiteral=/^(?:并非|不是|不属|仅供|假如|例如)|演示|示例|教学|样稿|截图|原话|转录|虚构|引用/u;
const nonProse=/[|｜\u0000-\u0008]|^(?:注|附注|注释|脚注|提示|备注|题注|示例|作者|日期|来源|参考(?:文献|资料)|PS|DOI|ISBN)\s*[:：]|https?:\/\/|@mail|&(nbsp|lt|gt);|\[\^|^\s*\[\d+\]/iu;
const bibliographic=/(?:\[[JjMmDdNnCcPp]\]|\b(?:DOI|ISBN|ISSN)\b|[期周]刊(?:号|[,，])|出版社\s*[,，.:：]|(?:第\d+卷|[12]\d{3}[,，;；])\s*(?:No\.|Vol\.|第?\d+期|\d{1,3}\s*[:：]))/u;
const disallowedPayload=/^(?:[”“‘’「」『』《》"'\x60]|[-+=*]{2,}|[0-9]+\s*(?:[./:\-]|[年月日号时分秒点℃%元岁])|[年月日号]\s*\d|星期[一二三四五六日天]|周[一二三四五六日天]|(?:未知|待定|略|缺失|空白|暂无)(?:[；;。！？!?])?$)/u;
const notePayload=/^(?:见|参看|参阅|摘自|引用自|录于|记在|待查)[\s《〔（【]|\b(?:e\.g\.|etc\.)$/iu;
const rightCue=/^[，,、：:；;。！？!?]|^(?:并(?:请|把|将|由|用|在|同时|于|保持|按|对|向|不|将其|检查|记录|保留|追踪|汇总|立即|确认|完成)|且|以及|同时|其中|以便|从而|或者|或由|随后|然后|才能|以免|务必|具体为)/u;
const terminal=/[。！？!?；;.]$/u;
const joinPunct=/[，,、：:]$/u;
const looksLikeMultiple=/(?:[。！？!?；;]\s*|[ \t]{2,})(?:[（(][一二三四五六七八九十\d]+[）)]|[①-⑳]|[一二三四五六七八九十]+、|[1-9]\d{0,2}[.、)])/u;
function markerView(s){
  // This conversion changes only one glyph to one code point.
  return s.replace(/[０-９Ａ-Ｚａ-ｚ．（）]/gu,x=>String.fromCodePoint(x.codePointAt(0)-65248));
}
function rank(s){
  if(/^[1-9]\d{0,2}$/u.test(s))return {family:"decimal",rank:Number(s),tier:30};
  if(/^[A-Z]$/u.test(s))return {family:"upper",rank:s.charCodeAt(0)-64,tier:45};
  if(/^[a-z]$/u.test(s))return {family:"lower",rank:s.charCodeAt(0)-96,tier:54};
  for(const [family,seq,tier] of [["han",han,10],["stem",stem,14],["roman",roman,20]])
    if(s.length===1&&seq.includes(s))return {family,rank:seq.indexOf(s)+1,tier};
  const m=s.match(/^([一二三四五六七八九])?十([一二三四五六七八九])?$/u);
  if(m)return {family:"han",rank:(m[1]?han.indexOf(m[1])+1:1)*10+(m[2]?han.indexOf(m[2])+1:0),tier:10};
  return null;
}
function marker(s){
  let m;
  if((m=s.match(/^([-*+]\s+\[[ xX]\])(?=\s)/u)))
    return {mark:m[0],style:"markdownCheckbox",rank:0,tier:69};
  if((m=s.match(/^([•●○◦▪◆◇■□▶►◉☑☐✓✔]|[-*+](?=\s))/u)))
    return {mark:m[1],style:"bullet:"+m[1],rank:0,tier:70};
  if((m=s.match(/^([①-⑳]|[⑴-⒇])/u))){
    const point=m[1].codePointAt(0),circle=point<0x2474;
    return {mark:m[1],style:circle?"circle":"circleParen",rank:point-(circle?0x245f:0x2473),tier:65};
  }
  if((m=s.match(/^([1-9]\d{0,2}(?:\.[1-9]\d{0,2}){1,4})(?:[.、])?(?=\s)/u))){
    const path=m[1].split(".").map(Number);
    return {mark:m[0],style:"path"+path.length,rank:path.at(-1),tier:35+path.length,path};
  }
  if((m=s.match(/^第([一二三四五六七八九十\d]{1,3})(步|项|点|条)[：:、]?(?=\s|[：:、])/u))){
    const r=rank(m[1]);
    if(r)return {...r,mark:m[0],style:r.family+"di"+m[2],tier:5};
  }
  if((m=s.match(/^第([一二三四五六七八九十\d]{1,3})(步|项|点|条)[：:、]/u))){
    const r=rank(m[1]);
    if(r)return {...r,mark:m[0],style:r.family+"di"+m[2],tier:5};
  }
  m=s.match(/^(\()?([一二三四五六七八九十\d]{1,3}|[A-Za-z甲乙丙丁戊己庚辛壬癸Ⅰ-Ⅻ])([)、.])/u);
  if(!m||m[1]&&m[3]!==")")return null;
  const r=rank(m[2]);if(!r)return null;
  if(m[3]==="."&&(/^\s*\d/u.test(s.slice(m[0].length))||r.family==="upper"&&!/^\s/u.test(s.slice(m[0].length))))return null;
  const sep=m[1]?"()":m[3];
  return {...r,mark:m[0],style:r.family+sep,tier:r.tier+(m[1]?5:m[3]===")"?3:0),
    ...(r.family==="decimal"?{path:[r.rank]}:{})};
}

const span=(start,end)=>({start,end});
function trimPrefix(chars,line,text){
  const markEnd=line.start+Array.from(text.trimEnd()).length;
  let contentStart=markEnd;
  while(contentStart<line.end&&isSpace(chars[contentStart]))contentStart++;
  return {markerSpan:span(line.start,markEnd),contentStart};
}
function payloadLooksStructural(s,m){
  if(!/\p{L}/u.test(s)||disallowedPayload.test(s)||bibliographic.test(s)||notePayload.test(s)||looksLikeMultiple.test(s)||nonProse.test(s))return false;
  if(m.path?.length>1&&/^(?:日|号|月|年|上午|下午|中午|晚上|凌晨|周[一二三四五六日天]|星期|到(?:达)?|抵达|返程|开学|放假|出发|开会|签到|回乡)/u.test(s))return false;
  if(m.family==="stem"&&m.style.endsWith("、")&&/^[甲乙丙丁戊己庚辛壬癸](?:[、和与]|双方|共同|签订|签署|签收|合作|协商|约定|同意|负责)/u.test(s))return false;
  if(m.style==="upper."&&/^[A-Z][a-z]{1,30}\s+[A-Za-z]/u.test(s)&&!/\p{Script=Han}/u.test(s))return false;
  return !/^[\d一二三四五六七八九十](?:[.、)）]|是奇数|是偶数)/u.test(s);
}
function token(chars,line){
  if(line.kind!=="source")return {...line,kind:"barrier"};
  const s=markerView(line.body);
  if(s.length>600)return {...line,kind:"barrier"};
  const foundTopic=s.match(topicMark);
  if(foundTopic){
    const head=foundTopic[0];
    const {markerSpan,contentStart}=trimPrefix(chars,line,head);
    const payload=chars.slice(contentStart,line.end).join("");
    if(!/^[\p{L}\p{N}][^\n。！？!?，,；;:：]{0,46}[:：]?$/u.test(payload)||nonProse.test(payload)||/^(?:待定|暂无|无题|缺失)$/u.test(payload))return {...line,kind:"barrier"};
    return {...line,kind:"heading",markerSpan,contentStart};
  }
  const m=marker(s);
  if(m){
    const {markerSpan,contentStart}=trimPrefix(chars,line,m.mark);
    const content=chars.slice(contentStart,line.end).join("");
    if(!payloadLooksStructural(content,m))return {...line,kind:"barrier"};
    const bodyColumn=widthOf(chars,line.lineStart,contentStart);
    return {...line,kind:"item",...m,markerSpan,contentStart,bodyColumn};
  }
  if((/^(?:步骤|要点|清单|计划|安排|材料|内容|事项|要求)(?:如下)?[:：]$/u.test(s)||frameCue.test(s)||categoryFrame.test(s)&&!weakOrLiteral.test(s))&&!nonProse.test(s))return {...line,kind:"frame"};
  if(nonProse.test(s)||bibliographic.test(s)||/^(?:[>［\[【]|(?:\d+[-/.])+\d+|[A-Z]\.\s|[-+*]|\s*$)/u.test(s))return {...line,kind:"barrier"};
  return {...line,kind:"prose"};
}

function attachesTo(next,active,last,following){
  if(next.line!==last.line+1||next.kind!=="prose"||next.width<active.bodyColumn||next.width<=active.width)return false;
  if(terminal.test(last.body)||!/\p{L}/u.test(next.body)||isReviewTooling(next.body)||looksLikeMultiple.test(next.body))return false;
  if(joinPunct.test(last.body)||rightCue.test(next.body))return true;
  // A hard wrap without lexical cue is accepted only at the exact content
  // column between two numbered peers. Different-width loose prose is not.
  return next.width===active.bodyColumn&&following?.line===next.line+1&&
    following.kind==="item"&&following.width===active.width&&following.style===active.style&&
    (active.rank>0&&following.rank===active.rank+1);
}
function isReviewTooling(s){
  return /^(?:(?:另见|备注|附注|附图|改写|提示|附表|附录|下面|上文|原文|摘录|结论|总结|证明|作者|标题|下一节)(?:[：:，,]|\s|$)|第[一二三四五六七八九十\d]+[章节篇])/u.test(s);
}
function childPath(parent,item){
  const path=item.path;
  return path?.length>1&&parent?.path?.length===path.length-1&&parent.path.every((v,i)=>v===path[i]);
}
const ordinaryStart=m=>m.rank===0||m.rank===1;
const matchFrame=(frame,item)=>frame.width===item.width&&frame.style===item.style;
function headingEvidence(row,peers){
  const contentSpan=span(row.contentStart??row.start,row.end);
  return {label:"TOPIC",basis:peers?"explicitListIntroduction":"explicitSectionMarker",confidence:"strongStructure",
    markerSpan:row.markerSpan??null,contentSpan,contentSegments:[contentSpan],fullSpan:span(row.start,row.end),
    proof:{style:row.articlePeerCount?"boundArticleHeading":peers?"listIntroduction":"sectionMarker",peerCount:row.articlePeerCount??peers??0,depth:0,ordinal:null,parentMarkerSpan:null,attachment:"singleLine",continuationEvidence:[]}
  };
}
function listEvidence(row,frame){
  const last=row.continuations.at(-1);
  const first=span(row.contentStart,row.end);
  return {label:"LIST_ITEM",basis:last?"orderedContinuation":frame.parent?"nestedPeerSequence":"peerSequence",
    confidence:last?"boundedContinuation":"strongStructure",markerSpan:row.markerSpan,
    contentSpan:span(row.contentStart,last?.end??row.end),
    contentSegments:[first,...row.continuations.map(x=>span(x.start,x.end))],
    fullSpan:span(row.start,last?.end??row.end),
    proof:{style:row.style,peerCount:frame.peers.length,depth:frame.depth,ordinal:row.rank||null,
      parentMarkerSpan:frame.parent?.markerSpan??null,attachment:last?row.attachment:"singleLine",continuationEvidence:row.continuations.map(part=>part.attachment)}
  };
}

// Deliberately independent of previous v3 semantic classification. Typed
// opaque blocks are barriers; they cannot become heading, peer or wrap.
export function deriveStructure(chars){
  const source=parseSourceBlocks(chars);
  const typed=source.map(row=>token(chars,row));
  const explicitLegalChapter=/^第[一二三四五六七八九十百零〇\d]{1,5}章[ 	、:：.]+/u;
  const numberedArticle=/^(?:han|decimal)di条$/u;
  const normativeSentence=/^[\p{Script=Han}][^。！？!?]{1,150}(?:应当|必须|不得|须|适用于)[^。！？!?]+。$/u;
  let chapterOpen=false;
  const peers=[];
  const promote=()=>{
    if(peers.length>=2){
      for(const row of peers){row.kind="heading";row.articlePeerCount=peers.length;}
    }
    peers.length=0;
  };
  for(let i=0;i<typed.length;i++){
    const row=typed[i];
    if(row.kind==="heading"){
      promote();chapterOpen=row.width===0&&explicitLegalChapter.test(markerView(row.body));continue;
    }
    if(!chapterOpen||row.kind==="blank")continue;
    if(row.kind!=="item"||row.width!==0||!numberedArticle.test(row.style)){
      if(source[i].kind!=="blank"){promote();chapterOpen=false;}
      continue;
    }
    const next=typed[i+1];
    const payload=chars.slice(row.contentStart,row.end).join("");
    if(!/^[\p{Script=Han}]{2,14}$/u.test(payload)||
      !next||next.kind!=="prose"||next.width!==0||!normativeSentence.test(next.body)||
      peers.length&&(peers.at(-1).rank+1!==row.rank||peers.at(-1).style!==row.style)){
      peers.length=0;chapterOpen=false;continue;
    }
    peers.push(row);i++;
  }
  promote();
  const frames=[],out=[];
  let intro=null,lastItem=null;
  function pop(){
    const frame=frames.pop();
    if(frame.peers.length<2)return;
    if(frame.intro)out.push(headingEvidence(frame.intro,frame.peers.length));
    for(const item of frame.peers)out.push(listEvidence(item,frame));
  }
  function flush(){while(frames.length)pop();intro=null;lastItem=null;}
  for(const [i,row] of typed.entries()){
    if(row.kind==="prose"&&lastItem){
      const existing=lastItem.continuations;
      const last=existing.at(-1)??lastItem;
      if(existing.length<4&&row.end-lastItem.start<=900&&attachesTo(row,lastItem,last,typed[i+1])){
        const attachment=joinPunct.test(last.body)||rightCue.test(row.body)?"alignedAndLinked":"alignedBetweenNumberedPeers";
        existing.push({...row,attachment});
        lastItem.attachment=existing.every(part=>part.attachment===attachment)?attachment:"mixedBoundEvidence";
        continue;
      }
    }
    if(row.kind!=="item"){
      flush();
      if(row.kind==="heading")out.push(headingEvidence(row));
      if(row.kind==="frame")intro=row;
      continue;
    }
    row.continuations=[];lastItem=row;
    while(frames.length&&row.width<frames.at(-1).width)pop();
    const matching=frames.findLastIndex(f=>matchFrame(f,row));
    if(matching>=0){
      while(frames.length-1>matching)pop();
      const f=frames.at(-1),prev=f.peers.at(-1);
      if((row.rank===0||row.rank===prev.rank+1)&&(!(row.path?.length>1)||childPath(f.parent,row))){
        f.peers.push(row);
        continue;
      }
      pop();
    }
    if(!ordinaryStart(row)){flush();continue;}
    while(frames.length){
      const top=frames.at(-1),parent=top.peers.at(-1);
      if(row.path?.length>1){
        if(childPath(parent,row))break;
      }else if(row.width>top.width||(row.width===top.width&&top.style!==row.style&&
        row.tier>parent.tier&&/[：:]$/u.test(parent.body)))break;
      pop();
    }
    const parent=frames.at(-1)?.peers.at(-1);
    if(row.path?.length>1&&!childPath(parent,row)){flush();continue;}
    if(frames.length>=depthLimit){flush();continue;}
    frames.push({width:row.width,style:row.style,parent,depth:frames.length,peers:[row],
      intro:intro&&row.line===intro.line+1&&row.width>=intro.width?intro:null});
    intro=null;
  }
  flush();
  return {evidence:out.sort((a,b)=>a.fullSpan.start-b.fullSpan.start||a.fullSpan.end-b.fullSpan.end),source};
}

