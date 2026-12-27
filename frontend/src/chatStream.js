/** Missing completion is ambiguous (commit may have succeeded). Reload, never auto-retry. */
export async function sendChat(path, body, receive) {
  const response = await fetch("/api/v1" + path + "/stream", {
    method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(body)
  });
  if (!response.ok) {
    const payload = await response.json().catch(()=>({}));
    throw Object.assign(new Error(payload.error?.message || "暂时无法发送，请稍后再试。"),{code:payload.error?.code});
  }
  const reader = response.body.pipeThrough(new TextDecoderStream("utf-8",{fatal:true})).getReader();
  let buffer = "";
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      const frames=(buffer+value).split("\n");
      buffer=frames.pop();
      for (const frame of frames) {
        if (!frame.trim()) continue;
        const data=JSON.parse(frame);
        if (data.event==="complete" && data.result?.version) return data.result;
        if (data.event==="error") throw Object.assign(new Error(data.message),{code:data.code});
        if (data.event==="progress" && ["reasoning","reply"].includes(data.kind)) receive(data.kind,data.text);
      }
    }
    throw new Error("回复中断，请重新加载会话。");
  } finally { reader.cancel().catch(()=>{}); }
}

// Do not flash partial fenced commands or raw JSON, even if a delimiter spans packets.
export function visibleReply(text) {
  return text.split(/\x60{3}[ \t]*smark\b/i,1)[0].replace(/\x60{1,3}[ \t]*(?:s(?:m(?:a(?:r(?:k)?)?)?)?)?$/i,"");
}

export const reducedMotion=()=>document.documentElement.dataset.motion==="reduced" ||
  matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Batch actual provider text. Avoid replaying a long backlog after a tab resumes. */
export function playback(render,review=false) {
  let timer, closed=false;
  const pending={reasoning:"",reply:""}, shown={reasoning:"",reply:""};
  function tick() {
    timer=null;
    if (closed) return;
    const instant=reducedMotion() || document.hidden;
    for(const key of ["reasoning","reply"]) {
      if(!pending[key])continue;
      const chars=Array.from(pending[key]);
      const size=instant ? chars.length : Math.max(2,Math.ceil(chars.length/6));
      shown[key]+=chars.slice(0,size).join("");
      pending[key]=chars.slice(size).join("");
      if(pending[key])break;
    }
    const hidden=review?shown.reply.search(/(?:^\s*\{|\x60{3}\s*(?:json|smark|\{))/i):-1;
    render(shown.reasoning,visibleReply(hidden<0?shown.reply:shown.reply.slice(0,hidden)),hidden>=0||/\x60{3}[ \t]*smark\b/i.test(shown.reply));
    if(pending.reasoning||pending.reply)timer=setTimeout(tick,32);
  }
  return {
    receive(kind,text) {
      if(closed)return;
      if(kind==="reply" && pending.reasoning){
        shown.reasoning+=pending.reasoning;
        pending.reasoning="";
      }
      pending[kind]+=text;
      timer??=setTimeout(tick,16);
    },
    async finish(result) {
      // Non-streaming compatible endpoints may return one JSON response.
      if (!closed && !shown.reply && !pending.reply && !shown.reasoning && !pending.reasoning) {
        pending.reasoning=result.reasoning||"";
        pending.reply=result.reply;
        tick();
      }
      for(let i=0;!closed && timer && i<12;i++)await new Promise(resolve=>setTimeout(resolve,32));
    },
    close(){closed=true;clearTimeout(timer);}
  };
}
