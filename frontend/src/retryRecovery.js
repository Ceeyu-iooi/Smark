// Only an opaque attempt ID is retained in this tab, never text, credentials or consent.
// The server enforces idempotency even if a delayed first POST arrives after a 404.
import { createAnnotationSubmitter, createRequestId } from "./requestIdentity.js";

export function createRetryRecovery(send, read, { viewer, storage, issueId = createRequestId, delay } = {}) {
  const memory = new Map();
  function get(key) {
    if (memory.has(key)) return memory.get(key);
    try {
      const id = storage?.()?.getItem(key);
      if (typeof id === "string" && /^[A-Za-z0-9_-]{1,36}$/.test(id)) return id;
    } catch { /* Tab storage unavailable: same-page recovery still works. */ }
  }
  function set(key,id) {
    if (id) memory.set(key,id); else memory.delete(key);
    try { if (id) storage?.()?.setItem(key,id); else storage?.()?.removeItem(key); } catch {}
  }
  const unknown = () => Object.assign(new Error("上次补跑是否已受理尚未确认。请稍后再试，将先按原编号核对，不会另建任务。"),{code:"unconfirmedSubmission"});
  return async input => {
    const {documentId,revisionId,previousJobId} = input;
    if (!previousJobId) throw new Error("需要原补跑任务。");
    const key = "smark.retry.pending.v1:" + JSON.stringify([viewer,documentId,revisionId,previousJobId]);
    const prior = get(key), id = prior || issueId();
    async function recover() {
      let receipt;
      try { receipt = await read("/jobs/"+id); }
      catch(e) { if (e.status===404) return null; throw unknown(); }
      const mode = receipt?.request?.mode ?? "hybrid";
      if (receipt?.id !== id || receipt.documentId !== documentId || receipt.revisionId !== revisionId ||
          receipt.previousJobId !== previousJobId || !receipt.request || !["model","local","hybrid"].includes(mode) ||
          typeof receipt.provider !== "string") throw unknown();
      set(key,null);
      return {id, recovered:true, mode, provider:receipt.provider};
    }
    if (prior) {
      const existing = await recover();
      if (existing) return existing;
    }
    set(key,id);
    try {
      await createAnnotationSubmitter(send,read,()=>id,delay)(input);
      set(key,null);
      return {id, recovered:false};
    } catch(e) {
      if (e.code === "requestIdConflict" && prior) {
        const existing = await recover();
        if (existing) return existing;
        throw unknown();
      }
      if (!prior && (e.status>=400 && e.status<500 || e.code==="queueFull" || e.code==="releaseDraining")) set(key,null);
      throw e;
    }
  };
}
