import {assertions as taxonomyAssertions} from "./taxonomy.js";
import {positions, requireValue, validateCoverage} from "./contract.js";
import {sourceSentences} from "./grounding.js";
import {localAssertionItems} from "./localAssertionItems.js";
import {localErrorsItems} from "./localErrors.js";
import {localIntentItems} from "./localIntent.js";
import {localSemanticItems} from "./localSemantic.js";
import {localSentimentItems} from "./localSentiment.js";
import {nonFactualContext,reconcileRoles,structuralItems} from "./localStructure.js";

function assertions(task,text,nlp) {
  try {
    return localAssertionItems(task,text,nlp);
  } catch (error) {
    if (error.code !== "localEvidenceInsufficient" || !nlp?.frames) throw error;
    return structuralItems(task,text,nlp.frames);
  }
}

// Resolve only entire neutral statements. One unsupported sentence, an
// embedded opinion, attribution or incomplete predicate defeats this proof.
function speechLayer(task,text,nlp,analyzer) {
  try {
    return analyzer(text,nlp);
  } catch (error) {
    if (!nlp?.localOnly || !["localSentimentUncertain","localIntentUncertain"].includes(error.code) ||
        text.length>1024 || /[？！?!；;，,：:“”‘’]|表达|声称|表示|要求|委托|感觉|请|怀疑|认为|恐怕|遗憾|满意|喜欢|失望|反对|赞同|感到|糟糕|友好|优秀|开心|感谢|讨厌|希望|批评|表扬|谴责|恶意|愤怒/u.test(text)) throw error;
    const sentences=sourceSentences(text);
    const events=assertions("events",text,nlp);
    // A verified event need not cover unrelated, independently classifiable
    // sentences. Keep the document-level analyzer (and its contextual vetoes);
    // only an *unlabeled* sentence with a matching, full-source event gets a fallback.
    const factual=new Set();
    for (const e of events) {
      if (!/^(?:交给|转交给|送给|送交|移交|交付|递交|提交|转交|归还|返还|支付|收购|签署|签订|收到|修复|制作|研发|购买|发布|参加|举办|出席|召开)$/u.test(e.label)) continue;
      for (const span of e.spans??[]) {
        if (span.surfaceText!==e.itemText) continue;
        factual.add(JSON.stringify([span.start,span.end,e.itemText]));
      }
    }
    if (!factual.size) throw error;
    const verifiedSpeechFacts=new Set();
    for (const {itemText,occurrence} of sentences){
      const start=positions(text,itemText)[occurrence],end=start+Array.from(itemText).length;
      if (factual.has(JSON.stringify([start,end,itemText])))
        verifiedSpeechFacts.add(JSON.stringify([itemText,occurrence]));
    }
    if (!verifiedSpeechFacts.size) throw error;
    return analyzer(text,{...nlp,verifiedSpeechFacts});
  }
}

const analyzers = new Map([
  ["relations", (text, nlp) => assertions("relations", text, nlp)],
  ["events", (text, nlp) => assertions("events", text, nlp)],
  ["sentiment", (text,nlp)=>speechLayer("sentiment",text,nlp,localSentimentItems)],
  ["intent", (text,nlp)=>speechLayer("intent",text,nlp,localIntentItems)],
  ["semantic", localSemanticItems],
  ["errors", localErrorsItems],
]);

export const hasLocalSixLayer = task => analyzers.has(task);
const insufficient = new Set(["localEvidenceInsufficient", "localIntentUncertain", "localSentimentUncertain",
  "localSemanticUncertain", "localErrorsUncertain", "localSentimentScopeUncertain", "incompleteLayer"]);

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
      requireValue(!nonFactualContext(text),"localEvidenceInsufficient");
      items=taxonomyAssertions(task,text)
      if(items.length)items=reconcileRoles(task,text,items,nlp)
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
