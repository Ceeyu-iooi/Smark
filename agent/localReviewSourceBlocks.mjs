// Stage 1: map original text to typed, ordered physical lines. The outline
// stage cannot promote an opaque block, even if its lines look numbered.
const quotePairs=new Map([["“","”"],["‘","’"],["「","」"],["『","』"],["《","》"],['"','"']]);
const ends=new Set(quotePairs.values());
const control=/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/u;
const knownBody=/^(?:#{1,6}\s+)?(?:【正文】|正文(?:开始)?|以下(?:是|为)正文|回到正文|继续正文|引用结束|引文结束|摘录结束|示例结束|转录结束|记录结束|附录结束|以上(?:是|为)引文)[.:：。]?$/u;
const resumeHeader=/^(?:#{1,6}\s+|第[一二三四五六七八九十百\d]{1,4}[篇章节部分]+\s+)(?:[\p{L}\p{N}].{1,35})$/u;
const scopeTitle=/^(?:#{1,6}\s+)?(?:【[^】]+】\s*)?(?:(?:附录|附件)\s*(?:[A-Z\d一二三四五六七八九十])?[.、:：\s]+)?(.{1,55})$/u;
const scopeCue=[
  // Only explicit document-copy titles, not ordinary meeting minutes or workflows.
  ["literal",/^(?:(?:(?:现场)?问答实录|(?:口述|录音)(?:转录|转写)|(?:采访|来信)原文|转写稿|(?:值班通话|发言)逐字稿|(?:以下(?:是|为))?(?:访客|客户|审阅者)原话(?:如下)?|以下(?:是|为)(?:来信|采访)原文|(?:简报|来信|记录)原件抄录))[：:]$/u],
  ["reference",/^(?:参考(?:文献|书目|资料|来源|链接)|引用(?:来源|文献|书目|资料)|所引(?:文献|书目)|文献(?:目录|表)|书目(?:清单)?|索引(?:片段)?|注释(?:目录|引文)?|资料来源|Bibliography|References)\s*[:：。]?$/iu],
  ["schedule",/^(?:.{0,14})?(?:日期(?:表|记录)?|日程(?:表|安排)?|日历|年月日|时间[轴表线]|时刻表|到期日|行程(?:表|安排)?|赛程(?:单|表|安排)?|年表|月历|版本(?:历史|号|对照|记录)|编号(?:历史|对照)|价目表|账单明细|成绩表)\s*[:：。]?$/u],
  ["literal",/^(?:例[\d一二三四五六七八九十]*|[样范]例|举例|示例(?:文本|格式|段落)?|模板(?:片段|原文)?|原始数据|逐字稿|(?:排版|书写|编号|标点|格式)(?:范例|说明|示例|演示)|文件内容|操作日志|录音(?:转写|转录|实录)|对话(?:抄录|转录|记录|实录)|聊天记录|会议(?:录音|逐字记录)|录音整理|聊天截图中的文字|引用|引语|引述|摘录|节选|转述|转录|原话|原文)(?:如下|为下)?[:：。]?$/u],
  ["literal",/^(?:.{0,45}(?:引用自|摘录自|节选自|(?:摘|引|转载)自|照抄|逐字记录|逐字转录|录音(?:转写|转录|实录)|对话(?:实录|记录|摘录|抄录|转录)|全文抄录|转写内容|抄录文本|复制粘贴|格式样例|演示编号|引用片段|引文如下|转录(?:内容|部分)|摘录如下|原文如下|原句如下|文中写道|[记载书]写道|(?:答|问|说|道|复述|载明|提到|举例|例如)如下|[写讲说答问]道|提到|载于|文中列出|如下所述|他说|她说|表示|发言如下)(?:.{0,24})[：:]|(?:示例|例子|例如|比如|譬如|举例)[：:]?.{0,14}[：:])$/u],
];
const attribution=/^[ （(\[【—\-]*(?:(?:上[述文面]|以上|前[述文几一二三\d]).{0,18}(?:示例|举例|引用|节选|摘录|转录|原文|出处|转述|所引|非正文)|(?:摘自|节选自|引自|转引自|转载自|来源[：:]|出处[：:]))/u;
const metaLine=/^(?:题注|附注|脚注|页码|版本号|文档编号|作者|编者|来源|出处|抄送|录音人|记录时间|说话人|引用格式|编辑日期|印发时间|版权所有|©|Copyright|DOI|ISBN|ISSN)\s*[:：]/iu;
const table=/^(?:[|｜]|[+-]{3,}\+)|[|｜].*[|｜]|\t\S+.*\t/u;
const dataLine=/^(?:\[\d{1,3}\].*(?:\d{4}|https?:\/\/|[JjMmDd]\]|等[.。]|(?:期刊|出版社))|(?:https?:\/\/|doi:)\S|(?:[0-9]{1,4}[-/年][0-9]{1,2}[-/月][0-9]{1,2}|[0-9]{1,2}月[0-9]{1,2}[日号])(?:\s|[、，,：:]|$)|[0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?(?:\s|[、，,：:]|$))/iu;

export const isSpace=x=>x!==undefined&&/\s/u.test(x);
export function widthOf(chars,from,end,startColumn=0){
  let width=startColumn;
  for(let i=from;i<end;i++)width+=chars[i]==="\t"?4-width%4:chars[i]==="\u3000"?2:1;
  return width;
}
function physicalLines(chars){
  const rows=[];let lineStart=0;
  for(let i=0;i<=chars.length;i++){
    if(i<chars.length&&!/[\r\n\u2028\u2029]/u.test(chars[i]))continue;
    let start=lineStart,end=i;
    while(start<end&&isSpace(chars[start]))start++;
    while(end>start&&isSpace(chars[end-1]))end--;
    rows.push({
      line:rows.length,lineStart,start,end,width:widthOf(chars,lineStart,start),
      body:chars.slice(start,end).join(""),kind:start===end?"blank":"source",context:null
    });
    if(chars[i]==="\r"&&chars[i+1]==="\n")i++;
    lineStart=i+1;
  }
  return rows;
}
function set(row,context){row.kind="opaque";row.context=context;}
function scope(s){
  const title=s.match(scopeTitle)?.[1]??s;
  for(const [kind,re] of scopeCue)if(re.test(s)||re.test(title))return kind;
  return null;
}
function fence(s){return s.match(/^(\x60{3,}|~{3,})(.*)$/u);}
function frontKind(rows,i){
  const delim=rows[i]?.body;
  if(i<0||!(delim==="---"||delim==="+++"))return null;
  if(!rows.slice(i+1,i+4).some(x=>/^[\p{L}\p{N}_-]{2,28}\s*[:=：]\s*\S/u.test(x.body)))return null;
  return delim;
}

// Balance same-line code spans by exact backtick run length. The result
// is only a quote-scanner view: no source character or offset is changed.
function quoteScanView(s){
  const runs=[...s.matchAll(/`+/gu)];
  if(runs.length<2)return s;
  const next=new Map(), closes=new Array(runs.length);
  for(let i=runs.length-1;i>=0;i--){
    const length=runs[i][0].length;
    closes[i]=next.get(length);
    next.set(length,i);
  }
  const out=[];
  let from=0;
  for(let i=0;i<runs.length;i++){
    const open=runs[i], end=closes[i];
    if(end===undefined)continue;
    let backslashes=0;
    while(s[open.index-1-backslashes]==="\\")backslashes++;
    if(backslashes%2!==0)continue;
    out.push(s.slice(from,open.index)," ");
    from=runs[end].index+runs[end][0].length;
    i=end;
  }
  return out.length?[...out,s.slice(from)].join(""):s;
}

export function parseSourceBlocks(chars){
  const rows=physicalLines(chars),first=rows.findIndex(x=>x.kind!=="blank");
  const front=frontKind(rows,first);
  const quotes=[];
  let inFront=false,code=null,comment=null,rawText=null,mdQuote=false,region=null,blankSince=false,indentedCode=false;
  for(const row of rows){
    const s=row.body;
    if(front&&row.line===first){set(row,"metadata");inFront=true;continue;}
    if(inFront){
      if(s)set(row,"metadata");
      if(s===front||front==="---"&&s==="...")inFront=false;
      continue;
    }
    if(code){
      if(s)set(row,"fenced");
      const candidate=fence(s);
      if(candidate?.[1][0]===code[0]&&candidate[1].length>=code.length&&!candidate[2].trim())code=null;
      continue;
    }
    if(comment){
      if(s)set(row,"literal");
      if(s.toLowerCase().includes(comment))comment=null;
      continue;
    }
    if(rawText){
      if(s)set(row,"literal");
      if(rawText.test(s))rawText=null;
      continue;
    }
    const codeIndent=/^(?: {4}|\t)/u.test(chars.slice(row.lineStart,row.start).join(""));
    if(s&&indentedCode){
      if(codeIndent){set(row,"fenced");continue;}
      indentedCode=false;
    }
    if(s&&codeIndent&&row.line===first){
      indentedCode=true;set(row,"fenced");continue;
    }
    if(!s){
      // A physical quote separator ends Markdown's lazy block. An explicit
      // multiline quote, reference section, or fence does not expire there.
      mdQuote=false;blankSince=true;continue;
    }
    if(control.test(s)){set(row,"literal");continue;}
    if(/^\s*>/u.test(s)){mdQuote=true;set(row,"quoted");continue;}
    if(mdQuote && !codeIndent && (/^(?:#{1,6}[ \t]+\S|[-+*][ \t]+\S)/u.test(s)||fence(s)))mdQuote=false;
    if(mdQuote){set(row,"quoted");continue;}
    const wasQuoted=quotes.length>0;
    const m=!wasQuoted&&fence(s);
    if(m){code=m[1];set(row,"fenced");continue;}
    // HTML raw-text and textarea blocks are content, not the document outline.
    // Keep the closing physical line opaque too: its trailing content cannot
    // provide a whole-line marker, and prefix lookalikes cannot close a block.
    const raw=!wasQuoted&&s.match(/^<(script|style|textarea|xmp)(?=[\t />])(?:[^>"']|"[^"]*"|'[^']*')*>/iu);
    if(raw){
      const closer=new RegExp("</"+raw[1]+"[ \\t]*>","iu");
      if(!closer.test(s.slice(raw[0].length)))rawText=closer;
      set(row,"literal");continue;
    }
    const startTag=!wasQuoted&&s.match(/^(<!--|<pre(?:\s[^>]*|)>|<code(?:\s[^>]*|)>)/iu);
    if(startTag){
      const marker=startTag[0].toLowerCase(),closer=marker==="<!--"?"-->":marker.startsWith("<pre")?"</pre>":"</code>";
      if(!s.toLowerCase().includes(closer))comment=closer;
      set(row,"literal");continue;
    }
    let invalidQuote=false;
    for(const c of quoteScanView(s)){
      if(quotes.at(-1)===c)quotes.pop();
      else if(quotePairs.has(c))quotes.push(quotePairs.get(c));
      else if(ends.has(c))invalidQuote=true;
    }
    if(wasQuoted||quotes.length||invalidQuote||/^[“‘「『《"]/u.test(s)){
      set(row,"quoted");continue;
    }
    if(knownBody.test(s)){region=null;blankSince=false;row.kind="separator";continue;}
    if(attribution.test(s)){
      // A trailing attribution is evidence about a contiguous preceding
      // fragment. Change the first-stage block type, not individual roles.
      let j=row.line-1;
      if(rows[j]?.kind==="blank")j--;
      while(j>=0&&rows[j].kind==="source"&&rows[j].width>=row.width){
        const title=resumeHeader.test(rows[j].body);
        if(region?.line===j)break;
        set(rows[j--],"quoted");
        if(title)break;
      }
      set(row,"reference");
      region={kind:"reference",width:row.width,line:row.line};
      blankSince=false;continue;
    }
    const opens=scope(s);
    if(opens){region={kind:opens,width:row.width,line:row.line};set(row,opens);blankSince=false;continue;}
    // End only at a physical boundary with an explicit new section or a
    // resumption marker. A blank alone cannot release a bibliography.
    if(region&&blankSince&&region.width>0&&row.width<region.width)region=null;
    if(region&&blankSince&&row.width<=region.width&&resumeHeader.test(s))region=null;
    blankSince=false;
    if(region){set(row,region.kind);continue;}
    if(metaLine.test(s)){set(row,"metadata");continue;}
    if(table.test(s)||dataLine.test(s)){set(row,"data");continue;}
    if(/^(?:-{3,}|\*{3,}|_{3,}|={3,})$/u.test(s))row.kind="separator";
  }
  return rows;
}

