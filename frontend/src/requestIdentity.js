/** Web Crypto UUIDs also work on LAN HTTP, where randomUUID is not exposed. */
export function createRequestId(cryptoProvider = globalThis.crypto) {
  if (typeof cryptoProvider?.randomUUID === "function")
    return cryptoProvider.randomUUID();
  const bytes = cryptoProvider.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const releaseDraining = error => error?.status === 503 && error.code === "releaseDraining";

/** One confirmation dialog owns its request IDs. A lost receipt never triggers another POST.
 * An explicit release-drain refusal means no task was accepted; wait for the
 * authenticated health contract to reopen before repeating the SAME request. */
export function createAnnotationSubmitter(send, read, issueId = createRequestId, delay = wait) {
  const attempts = new Map();
  let batchId;
  return async function submit({ documentId, revisionId, tasks, provider, previousJobId, autoRepair = false, mode, remoteConsent = true }) {
    const path = previousJobId ? `/jobs/${previousJobId}/retry` : "/jobs";
    // JobService compares the exact task array, including order, for a duplicate ID.
    const retryRepair = previousJobId && ["hybrid","model"].includes(mode) && remoteConsent && autoRepair;
    const input = previousJobId ? { ...(mode && { mode }), ...(provider && { provider }), ...(retryRepair && { autoRepair: true }) } :
      { documentId, revisionId, tasks, provider, ...(mode && {mode}), ...(autoRepair && { autoRepair: true }) };
    const key = JSON.stringify([path, documentId, revisionId, input, remoteConsent]);
    if (!attempts.has(key)) attempts.set(key, { id: issueId(), confirmed: false });
    const attempt = attempts.get(key);
    // A previous batch pass can have succeeded for only some of its documents.
    if (attempt.confirmed) return attempt.id;
    const matches = job => job?.id === attempt.id && job.documentId === documentId &&
      job.revisionId === revisionId && (previousJobId
        ? job.previousJobId === previousJobId && (!mode || (job.request?.mode ?? "hybrid") === mode) &&
          (!provider || job.provider === provider) && (job.request?.autoRepair === true) === Boolean(retryRepair)
        : !job.previousJobId && job.provider === provider &&
          (job.request?.mode ?? "hybrid") === (mode ?? "hybrid") &&
          JSON.stringify(job.request?.tasks) === JSON.stringify(tasks) &&
          (job.request?.autoRepair === true) === (autoRepair === true));
    const body = {
      ...input, requestId: attempt.id, remoteConsent,
      ...(!previousJobId && mode ? {batchId: batchId ??= attempt.id} : {}),
    };
    // At most 36 bounded probes, with five-second spacing. Never replay a
    // transport failure, a generic 503, or a response with unknown identity.
    let remainingPolls = 36;
    for (;;) {
      try {
        attempt.confirmed = matches(await send(path, body));
        break;
      } catch (error) {
        if (releaseDraining(error)) {
          let open = false;
          while (remainingPolls > 0) {
            remainingPolls--;
            await delay(5000);
            try {
              const health = await read("/health", { cache: "no-store", signal: AbortSignal.timeout(4000) });
              if (health?.status === "ready" && health.annotationAdmission === "open") {
                open = true;
                break;
              }
            } catch { /* The service may be restarting. A failed probe is not permission to repost. */ }
          }
          if (open) continue;
          throw Object.assign(new Error("服务器仍在维护，本次尚未受理；请维护完成后重试。"), {status:503,code:"releaseDraining"});
        }
        // A definite refusal should keep its own explanation, not look like a lost receipt.
        if ((error.status >= 400 && error.status < 500) || error.code === "queueFull") throw error;
        break;
      }
    }
    if (!attempt.confirmed) {
      try {
        attempt.confirmed = matches(await read(`/jobs/${attempt.id}`));
      } catch { /* No receipt yet. Keep the ID for the user's explicit resubmission. */ }
    }
    if (!attempt.confirmed)
      throw Object.assign(new Error("未能确认任务是否已受理。"), { code: "unconfirmedSubmission" });
    return attempt.id;
  };
}
