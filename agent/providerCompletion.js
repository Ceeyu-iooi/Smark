import { requireValue } from "./contract.js";
import { parseStrictJson } from "./json.js";

// A malformed HTTP body is not proof that the model completed a request.
// Keep it distinct from bad model JSON, which can spend an opted-in repair.
export function readProviderEnvelope(bytes) {
  let data;
  try {
    data = parseStrictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    requireValue(false, "invalidProviderResponse", "模型服务响应不完整，未自动重发。");
  }
  requireValue(data && typeof data === "object" && !Array.isArray(data) &&
    !data.error && Array.isArray(data.choices) && data.choices.length === 1 &&
    data.choices[0] && typeof data.choices[0] === "object" && !Array.isArray(data.choices[0]),
    "invalidProviderResponse", "模型服务响应格式不符，未自动重发。");
  return data;
}

/** Never copy a provider-supplied diagnostic string or a partial payload to logs.
 * Only bad text from a confirmed, ordinary stop is eligible for existing repair. */
export function readAnnotationCompletion(choice, log, chat = false) {
  const { message, finish_reason: reason } = choice;
  const refused = reason === "content_filter" || !!message?.refusal;
  log.finishCategory = refused ? "refusal" : reason === "length" ? "length" :
    reason === "stop" ? "stop" : "other";
  requireValue(!refused, "providerRefusal", "模型明确拒绝返回标注。");
  requireValue(reason === "stop", chat && reason==="length" ? "chatTokenLimit" : "incompleteCompletion", "模型未完整生成，未自动重发。");
  requireValue(typeof message?.content === "string" && !message.tool_calls?.length && !message.function_call,
    "invalidProviderResponse", "模型服务响应格式不符，未自动重发。");
  requireValue(message.content.length, "emptyCompletion");
  if (chat) return { reply:message.content, reasoning:message.reasoning_content };
  let payload;
  try {
    payload = parseStrictJson(message.content);
  } catch {
    requireValue(false, "invalidJson", "模型结果不是完整 JSON。");
  }
  requireValue(payload && typeof payload === "object" && !Array.isArray(payload), "invalidJson");
  return payload;
}
