import { smarkEnv } from "./env.js";
import {positions, requireValue} from "./contract.js";
import {convertAssertions} from "./assertionEvidence.js";
import {impossibleGregorianDates} from "./timeEvidence.js";
import {localAnalysis} from "./uieHints.js";

const verb=/^(?:签署|签订|购买|购入|购置|收到|接收|完成|修复|维修|研发|设计|开发|创办|成立|创建|加入|发布|出版|编写|撰写|建造|建成|发明|捐赠|制作|生产|推出|收购|收回|安装|更换|提交|展示|发现|获得|赢得|举办|召开|移交|交付|递交|转交|归还|赠送|提供|交给|送给|递给|转给|还给)$/u;
const transfer=/^(?:移交|交付|递交|转交|归还|赠送|提交|捐赠|提供|交给|送给|递给|转给|还给)$/u;
const excluded=/如果|假如|要是|假设|计划|拟定|否认|并非|没有|[未没不或将想欲被说称让令]|应该|应当|据说|据传|据悉|可能|准备|似乎|传闻|表示|原告|被告|示例|例如|演练|申请(?!了)|打算|听闻|拒绝|取消|要求|希望|以为|通知他|声称|承诺|假装|宣称|据报道|有望|疑似|并且|一旦|声言|告诉|建议|拟于/u;
const sequence=/^(?:随后|然后|之后|接着|后来|此后)$/u;
const delivered=/^(?:交给|递给|送给|还给|转给|转交给|移交给|交还给|递交给|归还给|交付给|送交给)$/u;
const completedPassive=/^(?:收购|收回|购买|购入|修复|维修|安装|更换|提交|接收|归还|发布|设计|制作|开发|建造|生产|发现)$/u;
const procedural=/^(?:申请|申报|报请|请示|咨询|登记|备案)$/u;
const when=/^(?:今天|昨天|昨日|前天|当日|当天|次日|昨夜|上周|上月|去年|(?:上)?(?:周|星期)[一二三四五六日天]|(?:\d{4}年)?(?:0?[1-9]|1[0-2])月(?:0?[1-9]|[12]\d|3[01])日)(?:上午|下午|清晨|晚上)?$/u;
const check=ok=>requireValue(ok,"localEvidenceInsufficient");

// A fiction marker scopes the assertion, not just the first noun. Keep this
// check ahead of all local extractors, including the lexical taxonomy.
export function nonFactualContext(text) {
  return /(?:^|[。！？；，,\n])\s*(?:在)?(?:这|那|该|一)?(?:部|本|个|篇|则)?(?:科幻|虚构|推理|武侠)?(?:小说|剧本|电影|影视剧|电视剧|故事|童话|寓言|漫画|游戏剧情|假想情境|示例|例句|假设场景)(?:《[^》\n]{1,40}》)?(?:当中|里面|之中|中|里|写道|提到|讲述|描写|描述|设定|[：:])/u.test(text);
}

// Numeric indices below coincide with source code points because eligible
// clauses are entirely BMP. Do not strip unknown characters to force a match.
function eligible(text) {
  if(typeof text!=="string" || text.length>256 ||
     !/^[\u3400-\u9fff0-9，；。]+。$/u.test(text) ||
     excluded.test(text.replace(/被(?=[\u3400-\u9fff]{2,16}了[，；。])|将(?=[\u3400-\u9fff]{1,20}给了?[\u3400-\u9fff]{2,16}[，；。])/gu,"")) ||
     nonFactualContext(text) || impossibleGregorianDates(text).length) return false;
  const clauses=text.slice(0,-1).split(/[。；]/u);
  return clauses.length<=4 && clauses.every((s,i)=>{
    const action=s.indexOf("了");
    return action>1 && verb.test(s.slice(action-2,action)) ||
      /[将把].{1,20}给了?[\u3400-\u9fff]{2,16}$/u.test(s) ||
      i>0 && sequence.test(s.slice(0,2)) && procedural.test(s.slice(action-2,action)) ||
      s.includes("由") && verb.test(s.slice(-2));
  });
}

export async function enrichLocalStructure(request,nlp,previous,analyze=localAnalysis) {
  if (request.mode!=="local" || smarkEnv("DUAL_NLP")!=="1" ||
      smarkEnv("UIE_HINTS")!=="1" || !Array.isArray(request.tasks) ||
      !["events","relations"].some(k=>request.tasks.includes(k) && previous?.layers?.[k]?.status!=="success") ||
      !eligible(request.text)) return nlp;
  const payload=await analyze(request.text,"syntax");
  return Array.isArray(payload?.frames) && payload.frames.length ? {...nlp,frames:payload.frames} : nlp;
}

// Compatibility with the original one-predicate offset tuple.
function expand(frame) {
  if(!Array.isArray(frame))return frame;
  check(frame.length===5 && frame.every(Number.isSafeInteger));
  const [a,b,c,d,e]=frame;
  return {span:[a,e+1],subjects:[[a,b]],predicate:[b,c],object:[d,e]};
}

function evidence(task,text,frame,cursor) {
  const pair=v=>Array.isArray(v)&&v.length===2&&v.every(Number.isSafeInteger);
  check(pair(frame?.span));
  const [from,end]=frame.span;
  check(from===cursor && from<end && end<=text.length && end-from<=65 &&
    /[。；，]/u.test(text[end-1]) && !/[。；]/u.test(text.slice(from,end-1)));
  const occurrence=(word,start)=>{
    const rank=positions(text,word).indexOf(start);
    check(rank>=0);
    return rank;
  };
  const value=(p,min=1,max=20)=>{
    check(pair(p) && from<=p[0] && p[1]<end && p[1]-p[0]>=min && p[1]-p[0]<=max);
    const s=text.slice(...p);
    check(/^[\u3400-\u9fff0-9]+$/u.test(s));
    return s;
  };
  const role=p=>{
    const itemText=value(p);
    return {itemText,occurrences:[occurrence(itemText,p[0])]};
  };
  const {subjects,predicate,object,recipient,time,location,background}=frame;
  check(Array.isArray(subjects)&&[1,2].includes(subjects.length));
  const marker=frame.marker && value(frame.marker,1,1);
  const label=value(predicate,2,marker?3:2);
  const ancillary=procedural.test(label);
  if(marker){
    check(subjects.length===1 && !time && !location && !background && !frame.connective);
    check(marker==="被" ? !recipient && object[0]===from && completedPassive.test(label) :
      /^[将把]$/u.test(marker) && recipient && object[0]<predicate[0] && delivered.test(label));
  }else{
    check(!/[被将]/u.test(text.slice(from,end)));
    check(verb.test(label) || (ancillary && frame.connective && subjects.length===1 &&
      !recipient && !time && !location && !background));
  }
  const actor=p=>{
    const name=value(p,2,16);
    check(!/^(?:自己|别人|对方|他们|她们|我们|大家|有人|某人|今天|昨日|昨天|明天|据悉|昨日)|[把由]/u.test(name));
    return name;
  };
  const names=subjects.map(actor);
  check(new Set(names).size===names.length);
  const theme=value(object);
  check(!/[及与和、]|之后|以前|的人|的事|为了|并于|的消息|的传闻|的说法|的报道/u.test(theme));
  if(marker)check(!/[被将把]/u.test(theme+names.join("")) && !/^(?:某人|他|她|有人|对方|自己)$/u.test(theme));
  if(recipient)check((transfer.test(label)||marker&&delivered.test(label))&&!names.includes(actor(recipient)));
  if(time)check(when.test(value(time)));
  if(location)check(value(location).length>=2);
  if(background)check(!time && !location && !recipient && object[0]!==from &&
    /^在[\u3400-\u9fff]{2,14}(?:指导|陪同|陪伴|协助|监督|见证|旁听|在场|主持|帮助|支持|配合)(?:时|下|期间)$/u.test(value(background)));

  // Account for every character between model slots. No dropped modal,
  // inferred subject, swapped patient or role borrowed from a neighbouring sentence.
  let at=from;
  const consume=(p,allowed)=>{
    check(at<=p[0] && allowed.test(text.slice(at,p[0])));
    at=p[1];
  };
  const passive=object[0]===from;
  if(frame.connective){
    check(from>0 && !passive && sequence.test(value(frame.connective,2,2)));
    consume(frame.connective,/^$/u);
  }
  if(passive)consume(object,/^$/u);
  if(marker==="被")consume(frame.marker,/^$/u);
  const leading=(time || background)?.[0]===from;
  if(leading)consume(time || background,/^$/u);
  consume(subjects[0],passive&&!marker?/^由$/u:leading?/^，?$/u:/^$/u);
  if(subjects.length===2)consume(subjects[1],/^[与和及]$/u);
  if(time&&!leading)consume(time,/^于?$/u);
  if(background&&!leading)consume(background,/^$/u);
  if(location)consume(location,/^在$/u);
  const frontObject=recipient && object[0]<predicate[0];
  if(frontObject){
    if(marker)consume(frame.marker,/^$/u);
    consume(object,marker?/^$/u:/^把$/u);
  }
  else if(recipient)consume(recipient,/^(?:向|给)$/u);
  consume(predicate,subjects.length===2?/^(?:共同|联合|一起)?$/u:/^$/u);
  if(!passive)consume(frontObject?recipient:object,marker?/^了?$/u:/^了$/u);
  if(marker==="被"){
    check(text.slice(at,end-1)==="了");
    at=end-1;
  }
  check(at===end-1);

  // A later filing or enquiry is not proof of a grant or transfer. It may
  // accompany a supported action only after all its own roles have matched.
  if(ancillary) {
    check(!/获得|批准|成功|通过|设计|购买|收购|移交|转交|签署|发布|完成/u.test(theme));
    return [];
  }

  const itemText=text.slice(from,end), core={itemText,occurrence:occurrence(itemText,from),label};
  const actors=subjects.map(role);
  if(task==="relations")
    return actors.map(subject=>({...core,subject,object:role(recipient??object)}));
  const roles={subject:actors,object:[role(object)]};
  if(time)roles.time=[role(time)];
  if(location)roles.location=[role(location)];
  return [{...core,roles}];
}

export function structuralItems(task,text,frames) {
  check(["events","relations"].includes(task) && eligible(text) &&
    Array.isArray(frames) && frames.length>0 && frames.length<=4);
  let cursor=0;
  const rows=[];
  for(const raw of frames) {
    const frame=expand(raw);
    const local=evidence(task,text,frame,cursor);
    check(local.length || (rows.length && raw===frames.at(-1)));
    rows.push(...local);
    cursor=frame.span[1];
  }
  check(cursor===text.length);
  const result=convertAssertions(task,rows,text);
  check(result.items.length===rows.length);
  return result.items;
}

// A noun phrase can contain a lexical predicate (e.g. a cooperation
// agreement). It cannot replace the action that governs the entire phrase.
function plausibleSubject(task,row) {
  const subjects=task==="relations"?[row.subject]:row.roles.subject??[];
  return subjects.every(({itemText:s})=>!/(?:准备|打算|即将|试图|希望|或许|似乎|可能|据传|据悉|据说|传言|听说|谎称|宣称|据报道|听闻|请求|要求|拟于|拒绝|想要|准备共同|提出了|申请了|希望能|以为|声称|否认)|(?:在|于).+(?:下|时|期间)$|(?:在|于)[^，]{1,12}\d日$|了$/u.test(s));
}

// Reject a lexical subject that swallowed an adjunct. Both paths must
// agree on the exact clause, predicate, and patient before narrowing it.
export function reconcileRoles(task,text,items,nlp) {
  if(!nlp?.localOnly)return items;
  const rows=reconcileCoactors(task,text,items,nlp);
  const supported=rows.filter(row=>plausibleSubject(task,row));
  if(!Array.isArray(nlp.frames))return supported;
  let syntax;
  try {syntax=structuralItems(task,text,nlp.frames)} catch {return supported}
  const span=r=>r?.spans?.length===1?r.spans[0]:null;
  const match=(a,b)=>a && b && a.start===b.start && a.end===b.end;
  const role=(r,k)=>task==="relations"?r?.[k]:r?.roles?.[k]?.length===1?r.roles[k][0]:null;
  return rows.flatMap(row=>{
    const keep=plausibleSubject(task,row)?[row]:[];
    const before=span(role(row,"subject")), clause=span(row);
    if(!before || !clause || row.roles?.cause || row.roles?.result)return keep;
    const f=nlp.frames.map(expand).find(x=>x.span[0]===clause.start && x.span[1]===clause.end);
    if(!f)return keep;
    const full=syntax.filter(s=>match(span(s),clause));
    const lexicalObject=span(role(row,"object"));
    if(before.end>=f.object[0] && before.start===clause.start &&
        text.slice(before.end,before.end+row.label.length)===row.label &&
        lexicalObject?.end===f.object[1] && lexicalObject.start>f.object[0] &&
        full.length && full.every(s=>match(span(role(s,"object")),{start:f.object[0],end:f.object[1]})))
      return full;
    if(!(f.background || f.time || f.location || f.connective) || f.subjects.length!==1 ||
        before.end!==f.predicate[0] || before.start!==clause.start)return keep;
    const proven=syntax.find(s=>s.label===row.label && match(span(s),clause) &&
      match(span(role(s,"object")),span(role(row,"object"))));
    const after=span(role(proven,"subject"));
    if(!after || after.start<before.start || after.end>before.end || match(before,after))return keep;
    return [proven];
  });
}

// In local-only mode reconcile only one old taxonomy row with a complete,
// independently proved two-actor frame for the very same predicate and object.
// No speculative split of names, organizations or merely mentioned people.
export function reconcileCoactors(task,text,taxonomy,nlp) {
  if(nlp?.localOnly!==true || !Array.isArray(nlp.frames) ||
      !nlp.frames.some(f=>Array.isArray(f?.subjects)&&f.subjects.length===2))return taxonomy;
  let syntax;
  try {syntax=structuralItems(task,text,nlp.frames)} catch {return taxonomy}
  const span=v=>v?.spans?.length===1?v.spans[0]:null;
  const same=(x,y)=>x&&y&&x.start===y.start&&x.end===y.end;
  return taxonomy.flatMap(row=>{
    const old=task==='events'?row.roles?.subject:row.subject?[row.subject]:[];
    const theme=task==='events'?row.roles?.object:row.object?[row.object]:[];
    if(old?.length!==1 || theme?.length!==1)return [row];
    const rows=syntax.filter(r=>(r.label===row.label || r.label+"了"===row.label) && same(span(r),span(row)) &&
      same(span(task==='events'?r.roles?.object?.[0]:r.object),span(theme[0])));
    const joint=task==='events' && rows.length===1?rows[0].roles?.subject:
      task==='relations' && rows.length===2?rows.map(r=>r.subject):[];
    if(joint?.length!==2)return [row];
    const [a,b]=joint.map(span), before=span(old[0]), clause=span(row);
    if(!before||!a||!b||a.start!==clause.start||a.start!==before.start||
        b.start!==a.end+1 || b.end>before.end ||
        !/^[和与及]$/u.test(text.slice(a.end,b.start)) ||
        !/^(?:共同|联合|一起)?$/u.test(text.slice(b.end,before.end)) ||
        text.slice(before.end,before.end+row.label.length)!==row.label)return [row];
    return task==='events'?[{...row,label:rows[0].label,roles:{...row.roles,subject:joint}}]:rows;
  });
}
