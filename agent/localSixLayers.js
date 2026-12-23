import {assertions} from "./taxonomy.js";
import {requireValue, validateCoverage} from "./contract.js";
import {localAssertionItems} from "./localAssertionItems.js";
import {localErrorsItems} from "./localErrors.js";
import {localIntentItems} from "./localIntent.js";
import {localSemanticItems} from "./localSemantic.js";
import {localSentimentItems} from "./localSentiment.js";

const analyzers = new Map([
  ["relations", (text, nlp) => localAssertionItems("relations", text, nlp)],
  ["events", (text, nlp) => localAssertionItems("events", text, nlp)],
  ["sentiment", localSentimentItems],
  ["intent", localIntentItems],
  ["semantic", localSemanticItems],
  ["errors", localErrorsItems],
]);

export const hasLocalSixLayer = task => analyzers.has(task);
const insufficient = new Set(["localEvidenceInsufficient", "localIntentUncertain", "localSentimentUncertain",
  "localSemanticUncertain", "localErrorsUncertain", "incompleteLayer"]);

// Both local and hybrid recovery run the same full-document checks. An
// abstention is never a valid replacement for a failed provider layer.
export function localSixItems(task, text, nlp, judgment = null, expand = false) {
  const analyze = analyzers.get(task);
  requireValue(analyze, "localTaskUnsupported");
  try {
    let items;
    if (judgment && (task === "events" || task === "relations")) {
      // The document recognizer already checks attribution, party direction,
      // denial and offsets. A failed short-sentence parser must not veto it.
      items = judgment(task, []);
      if (!items.length) items = judgment(task, analyze(text, nlp));
    } else if(expand && (task==="relations" || task==="events")){
      items=assertions(task,text)
      if(!items.length)items=analyze(text,nlp)
    } else items = analyze(text, nlp);
    requireValue(Array.isArray(items), "invalidAnnotation");
    // localErrorsItems rejects uninspectable text before scanning. A completed
    // scan with no findings is meaningful only for this diagnostic layer.
    requireValue(task === "errors" || items.length > 0, "localNoEvidence");
    validateCoverage(task, items, text);
    return items;
  } catch (error) {
    if (insufficient.has(error.code)) requireValue(false, "localNoEvidence");
    throw error;
  }
}
