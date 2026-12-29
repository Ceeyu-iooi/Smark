// Legacy speech candidates stay available for explicit edits without a review queue.
process.env.LEGACY_SPEECH_ONLY = "1";
await import("./editableReview.browser.mjs");
