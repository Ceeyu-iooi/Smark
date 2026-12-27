import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { assist } from "./assistant.js";
import { annotate, manual } from "./agent.js";
import { validateResponse, requireValue } from "./contract.js";
import { parseStrictJson } from "./json.js";
import { runtimeRoot } from "./provider.js";
import { enrichKeywordHints } from "./keywordHints.js";
import { enrichUieHints } from "./uieHints.js";
import { enrichLocalStructure } from "./localStructure.js";
import { enrichLocalOpinion } from "./localOpinion.js";
import {localAnalysis} from "./uieHints.js";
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
    result = await annotate(envelope.request, config, {
      mode,
      previousResponse: envelope.previousResponse,
      previousMode: envelope.previousMode,
      autoRepair: envelope.autoRepair === true,
      retryAutoRepair: envelope.retryAutoRepair === true && envelope.remoteConsent === true,
      localNlp: mode === "local" ? await enrichKeywordHints(envelope.request, enrichedNlp, envelope.previousResponse) : enrichedNlp,
      prepareKeywordFallback: mode === "hybrid" ? () =>
        enrichKeywordHints(envelope.request, enrichedNlp, envelope.previousResponse, {fallback: true}) : undefined,
      onProgress: (event) => {
        if (envelope.streamProgress)
          process.stdout.write(JSON.stringify(event) + "\n");
      },
    });
    if(mode==="local"){
      try {
        const review=await makeLocalSentimentReview(envelope.request,result,enrichedNlp,{analyze:analyzeOpinion});
        if(review){
          const candidate={...result,localSentimentReview:review};
          validateResponse(envelope.request,candidate);
          result=candidate;
        }
      }catch{/* review is optional; existing results stay untouched */}
    }
  }
  process.stdout.write(JSON.stringify(result) + "\n");
} catch (error) {
  process.stdout.write(
    JSON.stringify({
      error: {
        code: typeof error.code === "string" ? error.code : "invalidAnnotation",
        message: "智能体未完成，请检查输入、标注依赖或供应商配置。",
        retryable: false,
      },
    }) + "\n",
  );
  process.exitCode = 2;
} finally { if (process.argv[2] === "chat") process.stdin.destroy(); }
