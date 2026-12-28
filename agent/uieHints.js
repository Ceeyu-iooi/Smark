import { smarkEnv } from "./env.js";
import { hanlpRows } from "./localEvidence.js";
import {request as httpRequest} from "node:http";
import {Readable} from "node:stream";

// The experimental model runs locally. Never use a provider URL or an input
// field for this request: the raw source must not be forwarded outside the host.
export const uieEndpoint = "http://127.0.0.1:8089/v1/hints";
const maxReply = 32768, maxRows = 96;
const dateCue = /(?:[0-9一二三四五六七八九十两零〇]+[年月日时点分]|周[一二三四五六日天]|星期[一二三四五六日天]|[0-2]?[0-9][:：][0-5][0-9]|今天|昨天|明天|次日|清晨|上午|中午|下午|晚上|凌晨)/u;
const dateWords = /(?:每周|星期|工作日|周末|上午|中午|下午|晚上|凌晨|清晨|第二天|次日|今天|昨天|明天|今早|今夜|之间|期间|以内|之后|之前|截至|从|约|近|起|止|周|[年月日号时点分秒刻半整一二三四五六七八九十百零〇两天])/gu;
const dateRemainder = /^[0-9 :：、,，.．·\/－—~～至-]*$/u;
const money = /^(?:约|近|超过|不足)?\s*(?:人民币\s*|[¥￥＄$€]\s*)?(?:(?:[0-9]{1,3}(?:[,，][0-9]{3})+|[0-9]+)(?:[.．][0-9]+)?|[零〇一二三四五六七八九十百千万亿两]+)(?:\s*[千万亿])?\s*(?:人民币|美元|港元|港币|欧元|英镑|日元|新币|新加坡元|元|块钱)$/u;

export function validClockRanges(surface) {
  const clock = /(?<![0-9])([0-9]{1,2})(?:[:：]([0-9]{2}))?\s*[-－—~～至]\s*([0-9]{1,2})(?:[:：]([0-9]{2}))?(时)?/gu;
  for (const [,first,firstMinute,last,lastMinute,explicit] of surface.matchAll(clock)) {
    if (!firstMinute && !lastMinute && !explicit) continue;
    const a=Number(firstMinute??0), b=Number(lastMinute??0);
    if (+first>23 || +last>24 || a>59 || b>59 || (+last===24 && b!==0) ||
        +first*60+a>=+last*60+b) return false;
  }
  return true;
}

export function validateUieHints(text, payload) {
  if (payload?.schema !== 1 || !Array.isArray(payload.rows) || payload.rows.length > 96) return [];
  const source = Array.from(text), seen = new Set(), rows = [];
  for (const item of payload.rows) {
    if (!item || typeof item !== "object") continue;
    const {start,end,label,surface,score} = item;
    // HanLP returns tags, not calibrated probabilities. Only accept exact source spans.
    const han = item.engine==="hanlp2" && ["PERSON","LOCATION","ORGANIZATION"].includes(label);
    const org = item.engine==="uie-base" && label==="ORGANIZATION" &&
      Number.isFinite(score) && score>=0.65 && score<=1;
    if (han || org) {
      if (!Number.isInteger(start) || !Number.isInteger(end) || start<0 || end>source.length ||
          end-start<2 || end-start>48 || source.slice(start,end).join("")!==surface ||
          !/^[\p{L}\p{N}·（）()＆&-]+$/u.test(surface) || !/\p{L}/u.test(surface) ||
          (/某$/u.test(surface) && /[0-9]/u.test(source[end]??""))) continue;
      const key=JSON.stringify([start,end,label]);
      if (!seen.has(key)) { seen.add(key); rows.push([start,end,label]); }
      continue;
    }
    if (label !== "TIME" && label !== "MONEY") continue;
    const floor = label === "TIME" ? 0.55 : 0.65;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start<0 || end>source.length ||
        end<=start || end-start>48 || !Number.isFinite(score) || score<floor || score>1 ||
        source.slice(start,end).join("")!==surface) continue;
    // Reject clipped numbers and text that merely mentions temporal concepts.
    const before=source[start-1]??"", after=source[end]??"";
    if (/\d/u.test(before) && /^\d/u.test(surface) || /\d$/u.test(surface) && /\d/u.test(after)) continue;
    const prefix=source.slice(Math.max(0,start-5),start).join("");
    if (label === "TIME") {
      if (!dateCue.test(surface) || !dateRemainder.test(surface.replace(dateWords,"")) ||
          !validClockRanges(surface) ||
          (/\d[-－—~～:：]\s*$/u.test(prefix) && /^\d/u.test(surface))) continue;
    } else if (!money.test(surface) ||
      (/\d[.,．，]$/u.test(prefix) && /^\d/u.test(surface)) ||
      (/[零〇一二三四五六七八九十百千万亿两]$/u.test(prefix) &&
       /^[零〇一二三四五六七八九十百千万亿两]/u.test(surface))) continue;
    const key = JSON.stringify([start,end,label]);
    if (!seen.has(key)) { seen.add(key); rows.push([start,end,label]); }
  }
  return rows.sort((a,b)=>a[0]-b[0] || b[1]-a[1]).slice(0,maxRows);
}

function directLoopback(url,{method,headers,body,signal}) {
  if (url!==uieEndpoint) throw new TypeError("Invalid local UIE target");
  // Create a fresh direct client, rather than using Node's optional global
  // environment proxy support. Redirects are never followed.
  return new Promise((resolve,reject)=>{
    const pending=httpRequest({
      hostname:"127.0.0.1",port:8089,path:"/v1/hints",method,agent:false,signal,
      headers:{...headers,"content-length":Buffer.byteLength(body)},
    }, incoming => resolve({
      status: incoming.statusCode, ok: incoming.statusCode === 200,
      contentEncoding: incoming.headers["content-encoding"], body: Readable.toWeb(incoming),
    }));
    pending.once("error",reject);
    pending.end(body);
  });
}

export async function enrichUieHints(request, localNlp, {
  enabled=smarkEnv("UIE_HINTS")==="1", fetcher=directLoopback, dual=smarkEnv("DUAL_NLP")==="1", timeoutMs=dual?500:4500,
  previousResponse=null, diagnose=()=>{},
} = {}) {
  const tasks=dual?["ner","events","relations"]:["ner"];
  if (!enabled || !Array.isArray(request?.tasks) || !tasks.some(task=>
      request.tasks.includes(task) && previousResponse?.layers?.[task]?.status!=="success")) return localNlp;
  const withState = (state,rows=[]) => ({ ...localNlp, engine:localNlp?.engine??"unavailable", uie:{state,rows} });
  const text=request?.text;
  if (typeof text!=="string" || !text.isWellFormed() || !text.trim() ||
      text.length>2560) return withState("skippedSize");
  const chars=Array.from(text);
  if (chars.length>1280) return withState("skippedSize");
  try {
    // Dual mode owns document segmentation and caching. Only Mini needs outer windows.
    const maxSource=dual?1280:480;
    const independent=dual && request.mode==="local";
    const signal=AbortSignal.timeout(timeoutMs), unique=new Map();
    let incompleteHeads;

    for(let start=0;start<chars.length;start+=maxSource-50) {
      const fragment=chars.slice(start,start+maxSource).join("");
      if (fragment.trim()) {
        const headers=independent?{"x-smark-local":"ner-independent"}:{};
        let transient=false, payload;
        try {
          payload=await fetchWindow(fragment,fetcher,signal,code=>{
            diagnose(code); transient=code==="http-503";
          },headers);
        } catch(error) {
          if (!independent || !(signal.aborted || ["ECONNRESET","EPIPE"].includes(error?.code))) throw error;
          transient=true;
        }
        // The single-worker service fills its cache even if our first read times out.
        // Retry only one short bounded time, never a rejected format or an external call.
        if(independent && transient && hanlpRows(localNlp)===undefined && request.tasks.includes("ner") &&
            previousResponse?.layers?.ner?.status!=="success"){
          await new Promise(resolve=>setTimeout(resolve,80));
          payload=await fetchWindow(fragment,fetcher,AbortSignal.timeout(timeoutMs),diagnose,headers);
        }
        if (!payload) return withState("unavailable");
        if (payload.rows.length>96) return withState("unavailable");
        if(Object.hasOwn(payload,"incompleteHeads")){
          const failed=payload.incompleteHeads;
          if(!independent || chars.length>80 || !Array.isArray(failed) || !failed.length ||
              failed.length>4 || new Set(failed).size!==failed.length ||
              failed.some(head=>!["names","ORGANIZATION","TIME","MONEY"].includes(head)) ||
              payload.rows.some(row=>!row || !["hanlp2","uie-base"].includes(row.engine) ||
                failed.includes(row.engine==="hanlp2"?"names":row.label))) return withState("unavailable");
          incompleteHeads=failed;
        }
        const rows=[];
        for(const row of payload.rows) {
          if(!row || !Number.isInteger(row.start) || !Number.isInteger(row.end) ||
            row.start<0 || row.end>maxSource || (row.start===0 && start>0) ||
            (row.end===maxSource && start+maxSource<chars.length)) continue;
          rows.push({...row,start:start+row.start,end:start+row.end});
        }
        // Validate against full context so a window cannot cut a numeric prefix.
        for (const row of validateUieHints(text,{schema:1,rows})) unique.set(row.join(":"),row);
      }
      if (start+maxSource>=chars.length) break;
    }
    if(incompleteHeads) return {...localNlp,engine:localNlp?.engine??"unavailable",
      uie:{state:"partial",rows:[...unique.values()],incompleteHeads}};
    return withState("ready",[...unique.values()].sort((a,b)=>a[0]-b[0] || b[1]-a[1]).slice(0,maxRows));
  } catch (error) {
    const codes = new Set(["ECONNREFUSED","ECONNRESET","EHOSTUNREACH","EPIPE"]);
    diagnose(error?.name === "AbortError" || error?.name === "TimeoutError" ? "timeout" :
      codes.has(error?.code) ? error.code : error instanceof SyntaxError ? "invalid-json" : "unavailable");
    return withState("unavailable");
  }
}

// Separate timeout: a missing optional analysis must never discard NER.
export async function localAnalysis(text,kind,fetcher=directLoopback) {
  try {
    // The optional masked-language head scores each token against the whole
    // vocabulary. Give only longer spelling inputs a bounded extra budget.
    const size=kind==="spelling" ? Array.from(text).length : 0;
    const budget=450+Math.min(250,Math.max(0,size-128)*2);
    return await fetchWindow(text,fetcher,AbortSignal.timeout(budget),()=>{},{"x-smark-local":kind});
  } catch { return null; }
}

async function fetchWindow(text,fetcher,signal,diagnose,headers={}) {
  const reply=await fetcher(uieEndpoint,{
    method:"POST",headers:{"content-type":"application/json","accept-encoding":"identity",...headers},body:JSON.stringify({text}),
    redirect:"error",signal,
  });
  if (!reply.ok || !reply.body) {
    diagnose(Number.isInteger(reply.status) ? `http-${reply.status}` : "http-unavailable");
    await reply.body?.cancel(); return null;
  }
  // The loopback worker serves plain UTF-8. A contradictory encoding can
  // otherwise pass JSON validation when the received bytes happen to parse.
  const encoding = reply.contentEncoding ?? reply.headers?.get?.("content-encoding");
  if (encoding != null && encoding.trim().toLowerCase() !== "identity") {
    diagnose("unsupported-encoding");
    await reply.body.cancel();
    return null;
  }
  const reader=reply.body.getReader(), chunks=[];
  let bytes=0;
  for (;;) {
    const {done,value}=await reader.read();
    if (done) break;
    bytes+=value.length;
    if (bytes>maxReply) { await reader.cancel(); diagnose("oversized-response"); return null; }
    chunks.push(value);
  }
  const payload=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)));
  if (payload?.schema!==1 || !Array.isArray(payload.rows)) { diagnose("invalid-schema"); return null; }
  return payload;
}
