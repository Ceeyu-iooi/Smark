import { hanlpStageUsable } from "./localEvidence.js";
import { impossibleGregorianDates } from "./timeEvidence.js";
import { maskedPeople } from "./entityEvidence.js";
import { convertItems, requireValue, positions, maxKeywordCount } from "./contract.js";
import { localSentenceMentions } from "./hybrid.js";
import { sourceSentences } from "./grounding.js";
import { recordTokens, structuredRecord } from "./recordAlignment.js";

export const localTasks = new Set(["segmentation", "pos", "keywords", "ner", "paragraphs"]);
function ud(tag, word) {
  if (/^\p{P}$/u.test(word) || tag.startsWith("w")) return "PUNCT";
  if (/^\p{S}+$/u.test(word)) return "SYM";
  if (/^(?:nr|ns|nt|nz)/u.test(tag)) return "PROPN";
  if (/^(?:an|vn)/u.test(tag)) return "NOUN";
  return ({a:"ADJ",b:"ADJ",c:"CCONJ",d:"ADV",e:"INTJ",h:"X",i:"X",j:"NOUN",
    m:"NUM",n:"NOUN",p:"ADP",q:"NOUN",r:"PRON",s:"NOUN",t:"NOUN",u:"PART",v:"VERB",y:"PART",z:"ADJ"})[tag[0]] ?? "X";
}
// Project vocabulary is not a local-model prediction. Keep it source-bound and
// conservative: “武汉族谱” is not a standalone ethnic group mention.
function ethnonymRanges(text) {
  const chars = Array.from(text);
  return new Map(positions(text, "汉族").filter(start =>
    chars[start-1] !== "武" && chars[start+2] !== "谱").map(start => [start,start+2]));
}

function protectLocalTokens(text, words, ethnonyms) {
  // Reuse the same strict segmentation converter that checks full coverage,
  // so dictionary joining cannot jump over punctuation or whitespace.
  const grounded = convertItems("segmentation", words, text);
  if (!ethnonyms.size) return words;
  const corrected = [];
  for (let i=0; i<grounded.length; i++) {
    const item = grounded[i], first = item.spans[0];
    const end = ethnonyms.get(first.start);
    if (end !== undefined && first.end === end) {
      corrected.push({itemText:item.itemText,label:"NOUN"});
    } else if (end !== undefined && item.itemText==="汉" &&
               grounded[i+1]?.itemText==="族" &&
               grounded[i+1].spans[0].start===first.end &&
               grounded[i+1].spans[0].end===end) {
      corrected.push({itemText:"汉族",label:"NOUN"});
      i++;
    } else corrected.push(words[i]);
  }
  return corrected;
}

export function localItems(task, text, nlp, tokens = []) {
  requireValue(localTasks.has(task), "localTaskUnsupported");
  const ethnonyms = ["ner","pos","segmentation"].includes(task) ? ethnonymRanges(text) : new Map();
  if (task === "ner") {
    const fullScan=hanlpStageUsable(nlp,"rows") || nlp?.uie?.state==="ready";
    const partialScan=nlp?.uie?.state==="partial" && Array.isArray(nlp.uie.rows) && nlp.uie.rows.length>0;
    requireValue(fullScan || partialScan, "localNlpUnavailable");
    // Match within sentence boundaries, independent of the provider prompt budget.
    const impossibleDates=impossibleGregorianDates(text);
    const rows = new Map(), bySurface = new Map();
    let cachedPositions = 0;
    const surviving=new Set(partialScan ? nlp.uie.rows.map(row=>JSON.stringify(row)) : []);
    let groundedSurvivor=false;
    const indexAt = (word, start) => {
      if (bySurface.has(word)) return bySurface.get(word).get(start) ?? -1;
      const starts = positions(text,word);
      if (starts.length + cachedPositions > 40000) return starts.indexOf(start);
      const indices = new Map(starts.map((at,i)=>[at,i]));
      bySurface.set(word,indices);
      cachedPositions += starts.length;
      return indices.get(start) ?? -1;
    };
    for (const sentence of sourceSentences(text)) {
      // Use global occurrence offsets, also when the same sentence repeats.
      const start = sentenceStart(text,sentence);
      for (const {word,label,start:absoluteStart} of localSentenceMentions(sentence.itemText,start,nlp)) {
        const absoluteEnd = absoluteStart+Array.from(word).length;
        if (label==="TIME" && impossibleDates.some(r=>r.start<=absoluteStart && absoluteStart<r.end)) continue;
        if (label==="LOCATION" && [absoluteStart,absoluteStart-1].some(at => {
          const end = ethnonyms.get(at);
          return end !== undefined && absoluteEnd<=end;
        })) continue;
        const index = indexAt(word,absoluteStart);
        if(index>=0){
          rows.set(JSON.stringify([word,label,index]),{itemText:word,label,occurrence:index});
          if(surviving.has(JSON.stringify([absoluteStart,absoluteEnd,label]))) groundedSurvivor=true;
        }
      }
    }
    for(const {word,label,start} of maskedPeople(text)){
      const occurrence=indexAt(word,start);
      if(occurrence>=0) rows.set(JSON.stringify([word,label,occurrence]),{itemText:word,label,occurrence});
    }
    requireValue(fullScan || groundedSurvivor, "localNlpUnavailable");
    return convertItems(task,[...rows.values()],text);
  }
  if (task === "keywords") {
    requireValue(hanlpStageUsable(nlp,"keywords") && Array.isArray(nlp.keywords), "localNlpUnavailable");
    // HanLP can return 15; the persisted contract permits 10. Keep the
    // highest-ranked grounded words, not the first 10 unchecked suggestions.
    const words = [...new Set(nlp.keywords.filter(word => typeof word === "string" &&
      word.isWellFormed() && word.trim() && positions(text, word).length))];
    return convertItems(task, words.slice(0,maxKeywordCount).map(itemText=>({itemText})),text);
  }
  requireValue(hanlpStageUsable(nlp,"tokens") && Array.isArray(nlp.tokens) && nlp.tokens.length, "localNlpUnavailable");
  const rawWords = nlp.tokens.flatMap(([word,tag]) => (word.match(/[^\p{P}\s]+|\p{P}/gu) || []).map(itemText=>({itemText,label:ud(tag,itemText)})));
  const base = ethnonyms.size ? protectLocalTokens(text,rawWords,ethnonyms) : rawWords;
  const words = structuredRecord(text) ? recordTokens(text,base) : base;
  if (task === "segmentation") return convertItems(task,words,text);
  const fresh = convertItems("segmentation",words,text);
  requireValue(fresh.length === tokens.length && fresh.every((w,i)=>w.itemText===tokens[i].itemText &&
    w.spans[0].start===tokens[i].spans[0].start && w.spans[0].end===tokens[i].spans[0].end), "posDependencyMismatch");
  return convertItems(task,words.map(({label},tokenIndex)=>({label,tokenIndex})),text,tokens);
}
function sentenceStart(text,{itemText,occurrence}) {
  return positions(text,itemText)[occurrence];
}
