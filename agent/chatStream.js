import { requireValue } from "./contract.js";
import { parseStrictJson } from "./json.js";
import { readProviderEnvelope } from "./providerCompletion.js";

/** Decode a single OpenAI-compatible completion. A usage-only frame may follow stop.
 * Never retry the provider, forward diagnostic frames or accept a truncated stream. */
export async function readCompletion(response, emit) {
  const stream = emit && response.headers.get("content-type")?.includes("text/event-stream");
  const buffers = [], decoder = new TextDecoder("utf-8", {fatal:true});
  const message = {content:"", reasoning_content:""};
  const choice = {message};
  const result = {choices:[choice]};
  let length = 0, partial = "", done = false;
  const decode = (bytes, options) => {
    try { return decoder.decode(bytes, options); }
    catch { requireValue(false, "invalidProviderResponse"); }
  };
  function event(data) {
    if (!data) return;
    requireValue(!done, "invalidProviderResponse");
    if (data === "[DONE]") { done = true; return; }
    const frame = parseStrictJson(data);
    requireValue(frame && typeof frame === "object" && !Array.isArray(frame) &&
      !frame.error && Array.isArray(frame.choices) && frame.choices.length <= 1, "invalidProviderResponse");
    for (const key of ["id","model"]) if (frame[key] != null) result[key] = frame[key];
    // Some gateways split prompt details and completion totals over separate frames.
    if (frame.usage) {
      const usage = result.usage ??= {};
      for (const [key,value] of Object.entries(frame.usage)) {
        if (value == null || !/^(?:prompt_tokens|completion_tokens|input_tokens|output_tokens|total_tokens|cached_tokens|prompt_cache_hit_tokens|prompt_cache_miss_tokens|prompt_tokens_details|input_tokens_details)$/.test(key)) continue;
        if(key.endsWith("_details")) {
          const cached=value.cached_tokens;
          if(Number.isSafeInteger(cached)&&cached>=0)usage[key]={cached_tokens:cached};
        } else if(Number.isSafeInteger(value)&&value>=0)usage[key]=value;
      }
    }
    if (!frame.choices.length) return;
    requireValue(frame.choices[0] && typeof frame.choices[0] === "object" && !Array.isArray(frame.choices[0]), "invalidProviderResponse");
    const {delta = {}, finish_reason, index = 0} = frame.choices[0];
    requireValue(index === 0 && !choice.finish_reason && !delta?.refusal &&
      !delta?.tool_calls?.length && !delta?.function_call, "invalidProviderResponse");
    for (const key of ["reasoning_content","content"]) {
      const value = delta?.[key];
      if (!value) continue;
      requireValue(typeof value === "string" && message[key].length + value.length <= 65536, "responseTooLarge");
      message[key] += value;
      // Keep consuming long reasoning until the final reply. Bound only the display copy.
      const visible=key==="content" ? value : value.slice(0,Math.max(0,16000-message[key].length+value.length));
      if(visible)emit(key === "content" ? "reply" : "reasoning", visible.replace(/[\uD800-\uDBFF]$/,""));
    }
    if (finish_reason) choice.finish_reason = finish_reason;
  }
  for await (const bytes of response.body) {
    length += bytes.length;
    requireValue(length <= 8 * 1024 * 1024, "responseTooLarge");
    if (!stream) { buffers.push(bytes); continue; }
    partial += decode(bytes, {stream:true});
    const frames = partial.split(/\r?\n\r?\n/);
    partial = frames.pop();
    requireValue(partial.length <= 256 * 1024, "responseTooLarge");
    for (const frame of frames) event(frame.split(/\r?\n/).filter(s => s.startsWith("data:"))
      .map(s => s.slice(5).trimStart()).join("\n").trim());
  }
  if (!stream) return readProviderEnvelope(Buffer.concat(buffers));
  requireValue(done && !(partial + decode()).trim(), "incompleteCompletion");
  return result;
}
