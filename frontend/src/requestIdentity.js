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

/** One confirmation dialog owns its request IDs. A lost receipt never triggers another POST. */
export function createAnnotationSubmitter(send, read, issueId = createRequestId) {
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
    try {
      attempt.confirmed = matches(await send(path, {
        ...input, requestId: attempt.id, remoteConsent,
        ...(!previousJobId && mode ? {batchId: batchId ??= attempt.id} : {}),
      }));
    } catch (error) {
      // A definite refusal should keep its own explanation, not look like a lost receipt.
      if ((error.status >= 400 && error.status < 500) || error.code === "queueFull") throw error;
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
