import { smarkEnv } from "./env.js";
import { hanlpStageUsable } from "./localEvidence.js";
import {request as httpRequest} from "node:http";
import {localItems} from "./localAnnotation.js";

const maxBody=16000, maxReply=16000, maxText=1280;
function rank(body,signal) {
  return new Promise((resolve,reject)=>{
    const connection=httpRequest({hostname:"127.0.0.1",port:8091,path:"/v1/keywords",
      method:"POST",agent:false,signal,headers:{"content-type":"application/json","content-length":Buffer.byteLength(body)}},
    response=>{
      if (response.statusCode!==200) {response.destroy(); return resolve(null);}
      let bytes=0;
      const chunks=[];
      response.on("data",chunk=>{
        bytes+=chunk.length;
        if (bytes>maxReply) {response.destroy(); return resolve(null);}
        chunks.push(chunk);
      });
      response.on("end",()=>{
        try {resolve(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks))));}
        catch {resolve(null);}
      });
      response.on("error",reject);
    });
    connection.on("error",reject);
    connection.end(body);
  });
}

export async function enrichKeywordHints(request, localNlp, previousResponse, {fallback = false} = {}) {
  if (smarkEnv("LOCAL_KEYWORD_RANKER")!=="1" || (request?.mode!=="local" && !(request?.mode==="hybrid" && fallback)) ||
      !Array.isArray(request.tasks) || !request.tasks.includes("keywords") ||
      previousResponse?.layers?.keywords?.status==="success" ||
      !hanlpStageUsable(localNlp,"keywords") || !Array.isArray(localNlp.keywords) || !Array.isArray(localNlp.keywordPhrases) ||
      typeof request.text!=="string" || !request.text.isWellFormed() ||
      request.text.length>maxText*2 || Array.from(request.text).length>maxText) return localNlp;
  const {text}=request;
  try {
    const raw=localNlp.keywords;
    const top=localItems("keywords",text,localNlp).slice(0,5).map(x=>x.itemText);
    const body=JSON.stringify({text,raw,top,phrase:localNlp.keywordPhrases});
    if (Buffer.byteLength(body)>maxBody) return localNlp;
    const answer=await rank(body,AbortSignal.timeout(2500));
    if (answer?.schema!==1 || answer.state!=="ranked" || !Array.isArray(answer.words) ||
        !answer.words.length || answer.words.length>20 ||
        answer.words.some(w=>typeof w!=="string"||!w||!w.isWellFormed()||!text.includes(w))) return localNlp;
    return {...localNlp,keywords:answer.words};
  } catch {return localNlp;}
}
