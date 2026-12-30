import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { proposalDiff } from "./chatDiff.js";
import { assist } from "./assistant.js";
import { annotate, manual } from "./agent.js";
import { convertItems, validateResponse, requireValue } from "./contract.js";
import { parseStrictJson } from "./json.js";
import { runtimeRoot } from "./provider.js";
import { enrichKeywordHints } from "./keywordHints.js";
import { enrichUieHints } from "./uieHints.js";
import { enrichLocalStructure } from "./localStructure.js";
import { enrichLocalOpinion } from "./localOpinion.js";
import {localAnalysis} from "./uieHints.js";
import {assemblePartialSpeech} from "./partialSpeechReview.js";
import { directAnnotation } from "./directAnnotation.js";
import {speechEditableDraft} from "./editableDraft.js";
import {sourceSentenceRanges} from "./grounding.js";
import {makeLocalSentimentReview} from "./localSentimentReview.js";
import { enrichSpelling } from "./localSpelling.js";

try {
  const buffers = [];
  let bytes = 0;
  const chat = process.argv[2] === "chat";
  const stop = new AbortController();
  // Chat envelopes are a single JSON line. EOF on the open pipe is a stop request.
  const input = process.stdin.iterator({destroyOnReturn:false});
  for await (let chunk of input) {
    const cut = chat ? chunk.indexOf(10) : -1;
    if (cut >= 0) chunk = chunk.subarray(0, cut);
    bytes += chunk.length;
    requireValue(bytes <= 8 * 1024 * 1024, "inputTooLarge");
    buffers.push(chunk);
    if (cut >= 0) break;
  }
  const envelope = parseStrictJson(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(buffers)),
  );
  if (chat) {
    requireValue(envelope.action === "assist");
    process.stdin.once("end", () => stop.abort());
    if (process.stdin.readableEnded) stop.abort();
    process.stdin.resume();
    envelope.signal = stop.signal;
  }
  let result;
  if (envelope.action === "assist") result = await assist(envelope, undefined, (kind, text) => {
    process.stdout.write(JSON.stringify({event:"progress",kind,text})+"\n");
  });
  else if (envelope.action === "manual") result = manual(envelope);
  else if (envelope.action === "validateAutomatic")
    result = validateResponse(envelope.request, envelope.response);
  else {
    const mode = envelope.request?.mode ?? "hybrid";
    requireValue(["local","hybrid","model"].includes(mode), "invalidAnnotationMode");
    const tasks = envelope.request?.tasks;
    const effective = Array.isArray(tasks) ? new Set(tasks) : new Set();
    if (effective.has("pos")) effective.add("segmentation");
    const previousLayers = envelope.previousResponse?.layers;
    const paragraphsOnly = Array.isArray(tasks) && tasks.length > 0 && [...effective].every(task=>
      task==="paragraphs" || previousLayers?.[task]?.status==="success");
    requireValue(
      envelope.action === "annotate" && (mode === "local" || paragraphsOnly || envelope.remoteConsent === true),
      "remoteConsentRequired",
    );
    let config = mode === "local" || paragraphsOnly ? null : envelope.providerConfig;
    if (mode !== "local" && !paragraphsOnly && !config) {
      const settings = JSON.parse(
        await readFile(resolve(runtimeRoot, "model-providers.json"), "utf8"),
      );
      config = settings.providers.find(
        (item) => item.id === (envelope.provider || settings.provider),
      );
    }
    let enrichedNlp = mode === "model" ? null : await enrichUieHints(envelope.request, envelope.localNlp, {previousResponse:envelope.previousResponse});
    // Optional local inference has one bounded budget per receipt. A failed
    // sentence cannot erase independent review evidence or other layer results.
    const opinionCache=new Map();
    let opinionStarted;
    const analyzeOpinion=async(text,kind)=>{
      if(opinionCache.has(text))return opinionCache.get(text);
      opinionStarted??=performance.now();
      if(kind!=="opinion"||opinionCache.size>=6||performance.now()-opinionStarted>1950)return null;
      const value=await localAnalysis(text,kind);opinionCache.set(text,value);return value;
    };
    if (mode === "local") {
      enrichedNlp = await enrichLocalStructure(envelope.request, enrichedNlp, envelope.previousResponse);
      enrichedNlp = await enrichLocalOpinion(envelope.request, enrichedNlp, envelope.previousResponse, analyzeOpinion);
      enrichedNlp = await enrichSpelling(envelope.request, enrichedNlp, envelope.previousResponse);
    }
    // Hold a provisional failure until the grounded subset has been checked.
    // Emit a single terminal state per layer so the UI cannot flash failures.
    const deferred = new Map();
    result = await annotate(envelope.request, config, {
      mode,
      previousResponse: envelope.previousResponse,
      previousMode: envelope.previousMode,
      modelReview: mode === "model",
      autoRepair: envelope.autoRepair === true,
      retryAutoRepair: envelope.retryAutoRepair === true && envelope.remoteConsent === true,
      localNlp: mode === "local" ? await enrichKeywordHints(envelope.request, enrichedNlp, envelope.previousResponse) : enrichedNlp,
      prepareKeywordFallback: mode === "hybrid" ? () =>
        enrichKeywordHints(envelope.request, enrichedNlp, envelope.previousResponse, {fallback: true}) : undefined,
      onProgress: (event) => {
        if (!envelope.streamProgress) return;
        if (mode !== "model" && event.status === "failed" && event.phase === "validating")
          deferred.set(event.taskType, event);
        else process.stdout.write(JSON.stringify(event) + "\n");
      },
    });
    if(mode==="local"){
      if(enrichedNlp?.uie?.state==="partial" && result.execution){
        result.execution.localNerCoverage={state:"partial",incompleteHeads:enrichedNlp.uie.incompleteHeads};
      }
      try {
        const review=await makeLocalSentimentReview(envelope.request,result,enrichedNlp,{analyze:analyzeOpinion});
        if(review){
          const candidate={...result,localSentimentReview:review};
          validateResponse(envelope.request,candidate);
          // This legacy receipt can contain additional guarded UIE evidence.
          // Reuse those rows without another inference; a disagreement leaves
          // the sentence in review instead of arbitrarily preferring a label.
          const base=result.editableDraft?.tasks?.sentiment;
          if(base){
            const text=envelope.request.text;
            const extra=convertItems("sentiment",review.rows.filter(x=>x.label!==null)
              .map(({itemText,occurrence,label})=>({itemText,occurrence,label})),text);
            const conflicts=new Set();
            const combined=assemblePartialSpeech("sentiment",text,[],[...base.items,...extra],conflicts);
            candidate.editableDraft={...result.editableDraft,tasks:{...result.editableDraft.tasks,
              sentiment:speechEditableDraft("sentiment",text,combined,conflicts,envelope.request.mode)}};
            if(result.partialSpeechReview?.tasks?.sentiment){
              const covered=new Set(combined.map(item=>`${item.spans[0].start}:${item.spans[0].end}`));
              const missing=sourceSentenceRanges(text)
                .filter(({start,end})=>!covered.has(`${start}:${end}`))
                .map(({start,end})=>({start,end}));
              candidate.partialSpeechReview={...result.partialSpeechReview,tasks:{
                ...result.partialSpeechReview.tasks,
                sentiment:{items:combined,missing}}};
            }
            validateResponse(envelope.request,candidate);
          }
          result=candidate;
        }
      }catch{/* review is optional; existing results stay untouched */}
    }
    result = directAnnotation(envelope.request, result);
    for (const [task, event] of deferred) {
      const layer = result.layers[task];
      process.stdout.write(JSON.stringify({...event, status:layer.status, layer}) + "\n");
    }
  }
  if (envelope.action==="assist" && result.task) {
    const diff=proposalDiff(result,envelope.layers);
    if (diff.length<=100 && Buffer.byteLength(JSON.stringify(diff))<=16384) result.diff=diff;
  }
  process.stdout.write(JSON.stringify(result) + "\n");
} catch (error) {
  const explanations = {
    chatTokenLimit:"模型已用完本次输出额度。请缩小核查范围或关闭深度思考后重试。",
    responseTooLarge:"回答过长，请一次核查一个图层。",
    providerUnavailable:"连接模型服务失败，未自动重发。请检查网络后再发送。",
    invalidEndpoint:"模型地址不可用，请核对供应商配置。",
    missingApiKey:"请先在模型设置中配置密钥。",
    providerRefusal:"模型未能回答这个问题，请调整核查范围。",
    providerTimeout:"模型响应超时，请缩小核查范围或关闭深度思考后重试。",
    incompleteCompletion:"模型未返回完整结果，请重新生成。",
    providerRateLimited:"模型服务正在限流，请稍后重试。",
    providerAuthentication:"模型密钥未通过验证，请核对模型设置。",
    providerHttpError:"模型未接受本次请求，请核对模型名称和思考模式。",
    invalidProviderResponse:"模型响应格式不完整，请重新生成。",
    emptyCompletion:"模型未给出正文，请关闭深度思考或缩小范围后重试。"
  };
  const known=Object.hasOwn(explanations,error.code);
  process.stdout.write(
    JSON.stringify({
      error: {
        code: typeof error.code === "string" ? error.code : "invalidAnnotation",
        message: known ? explanations[error.code] : "智能体未完成，请检查输入、标注依赖或供应商配置。",
        retryable: false,
      },
    }) + "\n",
  );
  process.exitCode = 2;
} finally { if (process.argv[2] === "chat") process.stdin.destroy(); }
