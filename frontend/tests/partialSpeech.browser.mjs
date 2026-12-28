// PR121 legacy receipts must open in the same editable review workbench after
// upgrading, without any second inference request.
process.env.LEGACY_SPEECH_ONLY = "1";
await import("./editableReview.browser.mjs");
