import { smarkEnv } from "./env.js";
import { readFile, mkdir, writeFile, rename, unlink } from "node:fs/promises";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { hash, requireValue } from "./contract.js";
import {
  systemPrompt,
  promptVersion,
  hybridNerReferenceRepairVersion,
  promptForTasks,
  buildUserMessage,
} from "./prompts.js";
import { readAnnotationCompletion } from "./providerCompletion.js";

import { readCompletion } from "./chatStream.js";

export const runtimeRoot = resolve(
  smarkEnv("RUNTIME_ROOT") || "profile/runtime",
);
export async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}
export async function atomicJson(path, value) {
  await mkdir(resolve(path, ".."), { recursive: true });
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}
export function validateProvider(config) {
  requireValue(
    config && /^[a-z][a-z0-9_]{0,39}$/.test(config.id),
    "invalidProvider",
  );
  let url;
  try {
    url = new URL(config.baseUrl);
  } catch {
    requireValue(false, "invalidEndpoint", "供应商地址无效。");
  }
  requireValue(
    url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !/[\s\x00-\x1f]/.test(config.baseUrl) &&
      !isIP(url.hostname),
    "invalidEndpoint",
    "使用无凭据的公开 HTTPS 基础地址。",
  );
  requireValue(
    typeof config.model === "string" &&
      /^[A-Za-z0-9_.:/-]{1,120}$/.test(config.model),
    "invalidModel",
  );
  requireValue(
    typeof config.apiKey === "string" &&
      config.apiKey.trim() &&
      !/\s/.test(config.apiKey),
    "missingApiKey",
    "请先配置供应商密钥。",
  );
  requireValue(
    Number.isInteger(config.timeoutSeconds) &&
      config.timeoutSeconds >= 10 &&
      config.timeoutSeconds <= 240,
    "invalidTimeout",
  );
  requireValue(
    Number.isInteger(config.maxOutputTokens ?? 8192) &&
      (config.maxOutputTokens ?? 8192) >= 512 &&
      (config.maxOutputTokens ?? 8192) <= 32768,
    "invalidTokenLimit",
  );
  requireValue(
    config.jsonMode === undefined || typeof config.jsonMode === "boolean",
    "invalidResponseMode",
  );
  return config;
}
function privateAddress(address) {
  if (address.includes(":"))
    return /^(::|fc|fd|fe[89ab])/i.test(address) || address.includes("ffff:");
  const [a, b] = address.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}
/**
 * 估算稳定前缀 token 数（仅估算，不参与计费或统计口径）。
 * 中文按约 0.7 token/码点估算，用于说明前缀缓存的可复用长度；
 * 真实命中以供应商返回的 usage 为准。
 * @param {string} text system 文本
 * @returns {number} 估算 token 数
 */
export function estimateStablePrefixTokens(text) {
  return Math.floor(Array.from(text).length * 0.7);
}

/**
 * 组装一次模型请求体（纯函数，便于测试）。字段顺序固定：
 * system 恒定；user 为 text → sentences → semanticSegments → segmentation → mentions → tasks。
 * @param {{id:string,model:string,jsonMode?:boolean,maxOutputTokens?:number}} config 供应商配置
 * @param {string} text 原文块
 * @param {string[]} tasks 任务集合
 * @param {object} [context] 结构化上下文
 * @returns {object} 请求体
 */
export function buildRequest(config, text, tasks, context = {}) {
  const body = {
    model: config.model,
    messages: [
      { role: "system", content: promptForTasks() },
      { role: "user", content: buildUserMessage(text, tasks, context) },
    ],
    temperature: 0,
    max_tokens: config.maxOutputTokens || 8192,
    stream: false,
  };
  if (context.assistant) {
    body.messages = context.assistant.messages;
    if (context.assistant.onDelta && ["deepseek","aliyun"].includes(config.id)) {
      body.stream = true;
      body.stream_options = { include_usage: true };
    }
  }
  // Use a short deliberation for structured checks only on models supporting this effort.
  if (config.id==="aliyun" && context.assistant?.thinking && context.assistant.reviewing &&
      /^deepseek-v4\.1-flash(?:-\d{4})?$/.test(config.model)) body.reasoning_effort="low";
  if (!context.assistant && config.jsonMode !== false)
    body.response_format = { type: "json_object" };
  if (config.id === "deepseek") body.thinking = { type: context.assistant?.thinking ? "enabled" : "disabled" };
  if (config.id === "aliyun") body.enable_thinking = context.assistant?.thinking === true;
  return body;
}

export async function generate(config, text, tasks, context = {}) {
  validateProvider(config);
  const id = randomUUID(),
    startedAt = new Date().toISOString(),
    start = performance.now();
  const log = {
    id,
    jobId: context.jobId || null,
    provider: config.id,
    model: config.model,
    tasks,
    startedAt,
    state: "running",
    cache: "unknown",
    inputCodePoints: Array.from(text).length,
    promptTokens: null,
    completionTokens: null,
    cachedTokens: null,
    totalTokens: null,
    durationMs: null,
    errorCode: null,
    promptVersion: context.assistant?.version ?? promptVersion,
    ...(context.nerReferenceRepair === true && tasks.includes("ner") ? { repairPromptVersion:hybridNerReferenceRepairVersion } : {}),
    // 仅说明本次请求是否具备可复用的稳定前缀，以及估算长度（estimate，不是计费数字）。
    cacheScope: "prefix",
    stablePrefixTokensEstimate: estimateStablePrefixTokens(context.assistant?.prefix ?? systemPrompt),
  };
  const logPath = resolve(runtimeRoot, "model-logs", id + ".json");
  await atomicJson(logPath, log);
  try {
    const endpoint = config.baseUrl.replace(/\/$/, "") + "/chat/completions";
    const addresses = await lookup(new URL(endpoint).hostname, { all: true });
    requireValue(
      addresses.length &&
        !addresses.some((entry) => privateAddress(entry.address)),
      "invalidEndpoint",
      "供应商地址必须解析到公开网络。",
    );
    const body = buildRequest(config, text, tasks, context);
    log.thinking = context.assistant?.thinking === true;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + config.apiKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.any([AbortSignal.timeout(config.timeoutSeconds * 1000),context.assistant?.signal].filter(Boolean)),
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      requireValue(
        false,
        response.status === 401
          ? "providerAuthentication"
          : response.status === 429
            ? "providerRateLimited"
            : "providerHttpError",
        "模型服务请求失败，请核对配置或稍后显式重试。",
      );
    }
    const data = await readCompletion(response, context.assistant?.onDelta),
      usage = data.usage || {};
    const count = (value) =>
      Number.isSafeInteger(value) && value >= 0 ? value : null;
    log.promptTokens = count(usage.prompt_tokens) ?? count(usage.input_tokens);
    log.completionTokens = count(usage.completion_tokens) ?? count(usage.output_tokens);
    Object.assign(log, cacheUsage(usage, log.promptTokens));
    log.totalTokens = count(usage.total_tokens);
    log.providerRequestId =
      typeof data.id === "string" ? data.id.slice(0, 200) : null;
    log.resolvedModel =
      typeof data.model === "string" ? data.model.slice(0, 120) : null;
    const payload = readAnnotationCompletion(data.choices[0], log, !!context.assistant);
    log.state = "success";
    return { payload, log };
  } catch (error) {
    log.state = "failed";
    log.errorCode =
      context.assistant?.signal?.aborted ? "chatStopped" : error.name === "TimeoutError"
        ? "providerTimeout"
        : error.code || "providerUnavailable";
    throw Object.assign(new Error("模型调用未完成；没有自动重试。"), {
      code: log.errorCode,
      log,
    });
  } finally {
    log.finishedAt = new Date().toISOString();
    log.durationMs = Math.round(performance.now() - start);
    try {
      await atomicJson(logPath, log);
    } catch {
      // Never discard a completed response or mask a structured provider error on log write failure.
    }
  }
}
export async function recordCacheHit(config, tasks, jobId, text) {
  const id = randomUUID();
  await atomicJson(resolve(runtimeRoot, "model-logs", id + ".json"), {
    id,
    jobId,
    provider: config.id,
    model: config.model,
    tasks,
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    state: "success",
    cache: "local",
    inputCodePoints: Array.from(text).length,
    promptTokens: 0,
    completionTokens: 0,
    cachedTokens: 0,
    totalTokens: 0,
    durationMs: 0,
    promptVersion,
  });
}
export function cacheIdentity(config, text, isolatedProofread = false) {
  return hash(
    JSON.stringify([
      "source-contract-2.2",
      config.id,
      config.baseUrl,
      hash(config.apiKey),
      config.model,
      config.jsonMode,
      config.maxOutputTokens || 8192,
      "grounding-2.20.0",
      ...(isolatedProofread ? ["isolated-proofread-v1"] : []),
      hash(systemPrompt),
      hash(text),
    ]),
  );
}

// Compatible gateways can emit both vendor counters and placeholder detail fields.
// An exact hit/miss partition is checkable independently of the configured provider ID.
export function cacheUsage(usage,promptTokens) {
  const count=value=>Number.isSafeInteger(value)&&value>=0?value:null;
  const hit=count(usage.prompt_cache_hit_tokens), miss=count(usage.prompt_cache_miss_tokens);
  if (promptTokens===null && hit!==null && miss!==null) promptTokens=count(hit+miss);
  const exact=hit!==null && miss!==null && hit+miss===promptTokens;
  const reports=[hit,count(usage.prompt_tokens_details?.cached_tokens),
    count(usage.input_tokens_details?.cached_tokens),count(usage.cached_tokens)]
    .filter(n=>n!==null);
  let cachedTokens=exact ? hit : reports[0] ??
    (promptTokens!==null && miss!==null && miss<=promptTokens ? promptTokens-miss : null);
  // Ambiguous counters do not establish a measured hit or a measured miss.
  const inconsistentMiss=miss!==null && promptTokens!==null &&
    (miss>promptTokens || (reports.length>0 && reports[0]!==promptTokens-miss));
  const conflict=!exact && (new Set(reports).size>1 || inconsistentMiss || (hit!==null && miss!==null));
  if (conflict || (promptTokens!==null && cachedTokens>promptTokens)) cachedTokens=null;
  return {promptTokens,cachedTokens,cache:cachedTokens===null?"unknown":cachedTokens>0?"hit":"miss",
    cacheEvidence:conflict?"conflict":exact?"partition":reports.length?"reported":cachedTokens!==null?"missDifference":"unknown"};
}
