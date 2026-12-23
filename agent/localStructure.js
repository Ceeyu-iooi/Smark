import {positions, requireValue} from "./contract.js";
import {convertAssertions} from "./assertionEvidence.js";
import {impossibleGregorianDates} from "./timeEvidence.js";
import {localAnalysis} from "./uieHints.js";

const verb=/^(?:签署|签订|购买|购入|购置|收到|接收|完成|修复|维修|研发|设计|开发|创办|成立|创建|加入|发布|出版|编写|撰写|建造|建成|发明|捐赠|制作|生产|推出|收购|收回|安装|更换|提交|展示|发现|获得|赢得|举办|召开|移交|交付|递交|转交|归还|赠送|提供|交给|送给|递给|转给|还给)$/u;
const transfer=/^(?:移交|交付|递交|转交|归还|赠送|提交|捐赠|提供|交给|送给|递给|转给|还给)$/u;
const excluded=/如果|假如|要是|假设|计划|拟定|否认|并非|没有|[未没不或将想欲被说称让令]|应该|应当|据说|据传|据悉|可能|准备|似乎|传闻|表示|原告|被告|示例|例如|演练|申请|打算|听闻|拒绝|取消|要求|希望|以为|通知他|声称|承诺|假装|宣称|据报道|有望|疑似|并且|然后|一旦|声言|告诉|建议|拟于/u;
const when=/^(?:今天|昨天|昨日|前天|当日|当天|次日|昨夜|上周|上月|去年|(?:上)?(?:周|星期)[一二三四五六日天]|(?:\d{4}年)?(?:0?[1-9]|1[0-2])月(?:0?[1-9]|[12]\d|3[01])日)(?:上午|下午|清晨|晚上)?$/u;
const check=ok=>requireValue(ok,"localEvidenceInsufficient");

// Numeric indices below coincide with source code points because eligible
// clauses are entirely BMP. Do not strip unknown characters to force a match.
function eligible(text) {
  if(typeof text!=="string" || text.length>256 ||
     !/^[\u3400-\u9fff0-9，；。]+。$/u.test(text) || excluded.test(text) ||
     impossibleGregorianDates(text).length) return false;
  const clauses=text.slice(0,-1).split(/[。；]/u);
  return clauses.length<=4 && clauses.every(s=>{
    const action=s.indexOf("了");
    return action>1 && verb.test(s.slice(action-2,action)) ||
      s.includes("由") && verb.test(s.slice(-2));
  });
}

export async function enrichLocalStructure(request,nlp,previous,analyze=localAnalysis) {
  if (request.mode!=="local" || process.env.SEMANOTE_DUAL_NLP!=="1" ||
      process.env.SEMANOTE_UIE_HINTS!=="1" || !Array.isArray(request.tasks) ||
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
  const {subjects,predicate,object,recipient,time,location}=frame;
  check(Array.isArray(subjects)&&[1,2].includes(subjects.length));
  const label=value(predicate,2,2);
  check(verb.test(label));
  const actor=p=>{
    const name=value(p,2,16);
    check(!/^(?:自己|别人|对方|他们|她们|我们|大家|有人|某人|今天|昨日|昨天|明天|据悉|昨日)|[把由]/u.test(name));
    return name;
  };
  const names=subjects.map(actor);
  check(new Set(names).size===names.length);
  const theme=value(object);
  check(!/[及与和、]|之后|以前|的人|的事|为了|并于|的消息|的传闻|的说法|的报道/u.test(theme));
  if(recipient)check(transfer.test(label)&&!names.includes(actor(recipient)));
  if(time)check(when.test(value(time)));
  if(location)check(value(location).length>=2);

  // Account for every character between model slots. No dropped modal,
  // inferred subject, swapped patient or role borrowed from a neighbouring sentence.
  let at=from;
  const consume=(p,allowed)=>{
    check(at<=p[0] && allowed.test(text.slice(at,p[0])));
    at=p[1];
  };
  const passive=object[0]===from;
  if(passive)consume(object,/^$/u);
  const leading=time && time[0]===from;
  if(leading)consume(time,/^$/u);
  consume(subjects[0],passive?/^由$/u:leading?/^，?$/u:/^$/u);
  if(subjects.length===2)consume(subjects[1],/^[与和及]$/u);
  if(time&&!leading)consume(time,/^于?$/u);
  if(location)consume(location,/^在$/u);
  const frontObject=recipient && object[0]<predicate[0];
  if(frontObject)consume(object,/^把$/u);
  else if(recipient)consume(recipient,/^(?:向|给)$/u);
  consume(predicate,subjects.length===2?/^(?:共同|联合|一起)?$/u:/^$/u);
  if(!passive)consume(frontObject?recipient:object,/^了$/u);
  check(at===end-1);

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
    rows.push(...evidence(task,text,frame,cursor));
    cursor=frame.span[1];
  }
  check(cursor===text.length);
  const result=convertAssertions(task,rows,text);
  check(result.items.length===rows.length);
  return result.items;
}
