import { canonicalEntityMatcher } from "./unicodeEvidence.js";
import { explicitModelSymbol } from "./modelSymbolPos.js";
import { contradictedBareMoney } from "./moneyEvidence.js";
import { resolveEntity } from "./hybrid.js";
import { entityLabels, labels as layerLabels, positions, requireValue } from "./contract.js";

/** JSON object keys are strings. Do not coerce blanks, signs or fractions to indexes. */
export function indexValue(value) {
  return typeof value === "string" && /^(0|[1-9]\d*)$/.test(value) ? Number(value) : value;
}

/** Accept equivalent encodings of the *same* complete classification. No padding
 * or default labels. Text/evidence tuples still go through the original parser. */
export function orderedLabels(task, payload, units, modelOnly = false) {
  const value = payload[task];
  let labels = payload[task + "Labels"] ?? payload[task + "_labels"];
  // Some pure-model sentence replies echo both the sentence ID and its entire
  // literal row: [id, source sentence, label, source occurrence]. Never strip
  // an arbitrary column or reinterpret an evidence dictionary as sentence IDs.
  // Check the whole block before accepting any label. sourceSentences computed
  // occurrence from every literal match in the block (including substrings).
  if (modelOnly && (task==="sentiment" || task==="intent") && Array.isArray(value) &&
      value.some(row=>Array.isArray(row) && row.length===4 && typeof row[1]==="string" &&
        typeof row[2]==="string" && Number.isSafeInteger(indexValue(row[0])) &&
        // Preserve legacy evidence tuples whose middle fields already are a
        // canonical label and a quoted occurrence (not a source echo + label).
        !(layerLabels[task].includes(row[1]) && Number.isSafeInteger(indexValue(row[2]))))) {
    requireValue(!Object.hasOwn(payload,"evidence") && units.length>0 && value.length===units.length &&
      value.every((row,i)=>Array.isArray(row) && row.length===4 && row[0]===i &&
        row[1]===units[i].itemText && layerLabels[task].includes(row[2]) &&
        Number.isSafeInteger(row[3]) && row[3]>=0 && row[3]===units[i].occurrence), "invalidEvidenceReference");
    const direct=value.map(row=>row[2]);
    // A second complete named representation must independently agree in order.
    for (const k of [task+"Labels",task+"_labels"]) if (Object.hasOwn(payload,k)) {
      const other=payload[k];
      // Only a complete plain parallel array or an exact index→label object.
      // Do not ignore extra fields, including contradictory literal evidence.
      requireValue(other && typeof other==="object" && Object.keys(other).length===direct.length &&
        direct.every((label,i)=>Object.hasOwn(other,i) && other[i]===label),"invalidEvidenceReference");
    }
    return direct;
  }
  // Some pure-model replies use the ordinary layer key for indexed records.
  // Only exact {index,label} pairs qualify, never a literal/evidence tuple.
  // If both representations are present they must independently agree.
  if (modelOnly && task === "semantic" && Array.isArray(value) &&
      value.some(row => row && typeof row === "object" && !Array.isArray(row) && Object.hasOwn(row,"index"))) {
    requireValue(!Array.isArray(payload.evidence) && value.every(row =>
      row && typeof row === "object" && !Array.isArray(row) &&
      Object.keys(row).length === 2 && Object.hasOwn(row,"index") && Object.hasOwn(row,"label")),
      "invalidEvidenceReference");
    const direct = orderedLabels(task, {semanticLabels:value}, units);
    for (const key of ["semanticLabels","semantic_labels"]) if (Object.hasOwn(payload,key)) {
      const other = orderedLabels(task, {semanticLabels:payload[key]}, units);
      requireValue(other && direct.every((label,i)=>label===other[i]), "invalidEvidenceReference");
    }
    return direct;
  }
  if (labels === undefined) {
    labels = value;
    if (Array.isArray(value) && !value.every(label => typeof label === "string")) {
      // Without a shared evidence dictionary, numeric references are source
      // unit IDs. Resolve them before equal surfaces lose their identity.
      if (Array.isArray(payload.evidence) ||
          !value.every(row => Array.isArray(row) && Number.isSafeInteger(indexValue(row[0])))) return null;
      // Providers sometimes quote IDs. A literal digit present in the source
      // keeps its legacy evidence meaning; never reinterpret it as an ID.
      if (value.some(row => typeof row[0] === "string")) {
        const source = units.map(unit => unit.itemText).join("\n");
        if (value.some(row => typeof row[0] === "string" && source.includes(row[0]))) return null;
      }
      labels = value.map(row => {
        const index = indexValue(row[0]);
        requireValue(row.length === 2 ||
          (row.length === 3 && units[index] && indexValue(row[2]) === units[index].occurrence),
          "invalidEvidenceReference");
        return [index, row[1]];
      });
    }
  }
  if (!labels || typeof labels !== "object") return null;
  if (!Array.isArray(labels)) labels = Object.entries(labels);
  requireValue(labels.length === units.length, "incompleteSentenceLabels");
  if (labels.every(label => typeof label === "string")) return labels;
  const indexed = new Map();
  for (const entry of labels) {
    const pair = Array.isArray(entry) ? entry : [entry?.index, entry?.label];
    const index = indexValue(pair[0]);
    requireValue(pair.length === 2 && Number.isSafeInteger(index) && units[index] &&
      !indexed.has(index) && typeof pair[1] === "string", "invalidEvidenceReference");
    indexed.set(index, pair[1]);
  }
  return units.map((_, index) => indexed.get(index));
}

// A model may repeat a previously accepted name ID in a four-column row
// for a later sentence. Resolve the literal only with a unique new anchor.
function repeatedName(input, hints, sentences, accepted) {
  if (!Array.isArray(input) || input.length !== 4) return;
  const [id, label, index, nth] = input;
  const source = Number.isSafeInteger(id) && hints[id]?.row;
  if (!source || !accepted.has(id) || source[1] !== label ||
      !["PERSON", "ORGANIZATION"].includes(label) || nth !== 0 ||
      !Number.isSafeInteger(index) || index <= source[2] || !sentences[index]) return;
  const word = source[0];
  if (positions(sentences[index].itemText, word).length !== 1 ||
      hints.some(h => h.row[2] === index && h.row[0] === word && h.row[1] !== label)) return;
  return [word, label, index, nth];
}

// Some replies number the output rows themselves. Require a contiguous
// sequence, multiple independent dictionary offsets in different sentences,
// and strictly increasing literal coordinates. A lone wrong ID is not proof.
function enumeratedLiterals(rows, hints, sentences) {
  if (!hints.length || rows.length < 3 || rows.length > 128 ||
      !rows.every((r,i) => Array.isArray(r) && r.length === 5 && r[0] === i)) return;
  const moved = new Set(), seen = new Map(), literals = [];
  let lastSentence = -1, lastStart = -1;
  for (const [id,word,label,index,nth] of rows) {
    if (typeof word !== "string" || !word.trim() || !entityLabels.includes(label) ||
        !Number.isSafeInteger(index) || !sentences[index] || index < lastSentence ||
        !Number.isSafeInteger(nth) || nth < 0) return;
    const hits = positions(sentences[index].itemText, word);
    const prev = seen.get(word);
    const ordinal = hits.length === 1 && prev && prev.index < index &&
      prev.label === label && prev.count === nth &&
      sentences.slice(0,index).reduce((sum,s) => sum + positions(s.itemText,word).length,0) === nth ? 0 : nth;
    const start = hits[ordinal];
    if (start === undefined || (index === lastSentence && start <= lastStart)) return;
    const anchor = hints.findIndex(({row:r}) => r[0] === word && r[2] === index && r[3] === ordinal);
    if (anchor !== -1) {
      if (hints[anchor].row[1] !== label) return;
      if (anchor !== id && hints[id] && hints[id].row[2] !== index) moved.add(index);
    }
    seen.set(word, { label, index, count:(prev?.count ?? 0) + 1 });
    literals.push([word,label,index,ordinal]);
    lastSentence = index;
    lastStart = start;
  }
  if (moved.size >= 2) return literals;
}

// An ID list may repeat zero for *each* occurrence. Correct only when
// every occurrence is explicitly selected and another unique selected
// mention separates the two. Do not expand one ID into extra mentions.
function repeatedSelection(rows, hints, sentences) {
  if (!hints.length || rows.length > hints.length ||
      !rows.every((r,i) => Array.isArray(r) && r.length === 4 && Number.isSafeInteger(r[0]) &&
      hints[r[0]] && (!i || rows[i-1][0] < r[0]) &&
      hints[r[0]].row[1] === r[1] && hints[r[0]].row[2] === r[2])) return;
  const selected = rows.map(([id]) => hints[id].row);
  let changed = false;
  for (const [i,[word,label,index,nth]] of selected.entries()) {
    if (rows[i][3] === nth) continue;
    if (!nth || rows[i][3] !== 0 || !sentences[index]) return;
    const hits = positions(sentences[index].itemText, word);
    const group = selected.filter(r => r[0] === word && r[1] === label && r[2] === index);
    if (hits.length !== group.length || !group.every((r,j) => r[3] === j)) return;
    if (!selected.slice(0,i).some(([w,,s,n],j) => {
      if (index !== s || n !== 0 || rows[j][3] !== 0) return false;
      const anchors = positions(sentences[s].itemText,w);
      return anchors.length === 1 && hits[nth-1] < anchors[0] && anchors[0] < hits[nth];
    })) return;
    changed = true;
  }
  if (changed) return selected;
}

// Some providers count selected entities of a type, not occurrences of
// one literal. Only trust a complete, ordered ID list with independent
// evidence of this mistake. Never move an ID to a different sentence.
function indexedSelection(rows, hints, sentences) {
  if (!hints.length || rows.length > hints.length) return rows;
  const selected = new Set(), conflicts = [];
  const prior = new Map();
  const echo = rows.every(row => Array.isArray(row) && row.length === 5);
  let previous = -1;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== (echo ? 5 : 4)) return rows;
    const [id, label, index, nth] = echo ? [row[0], ...row.slice(2)] : row;
    const ref = Number.isSafeInteger(id) && hints[id]?.row;
    if (!ref || id <= previous || ref[1] !== label || ref[2] !== index ||
        !Number.isSafeInteger(nth) || nth < 0 || nth >= rows.length) return rows;
    previous = id;
    selected.add(JSON.stringify(ref));
    if (ref[3] !== nth) {
      if (nth > (prior.get(index) ?? 0) || nth < ref[3]) return rows;
      conflicts.push([id, label, index, nth]);
    }
    prior.set(index, (prior.get(index) ?? 0) + 1);
  }
  const invalid = new Set();
  let blockOrdinals = conflicts.length > 0;
  for (const [id, label, index, nth] of conflicts) {
    const [word] = hints[id].row;
    const count = positions(sentences[index].itemText, word).length;
    if (count !== 1 || nth !== hints[id].occurrence ||
        !hints.some(h => h.row[0] === word && h.row[1] === label && h.row[2] < index &&
          selected.has(JSON.stringify(h.row)))) blockOrdinals = false;
    if (nth >= count) invalid.add(index + ":" + label);
    // A rival valid ordinal must also be selected, or provably violate
    // source order in a sequence where every ID echoes its literal.
    else if (!selected.has(JSON.stringify([word, label, index, nth]))) {
      const source = sentences[index].itemText;
      const rival = positions(source, word)[nth];
      const anchor = positions(source,word)[hints[id].row[3]];
      if (!echo || !rows.some(([other,literal,,sentence,ordinal]) => {
        const ref = hints[other].row;
        if (other <= id || sentence !== index || ref[0] !== literal) return false;
        const hits = positions(source,literal);
        if (hits.length !== 1 && ref[3] !== ordinal) return false;
        const point = hits[ref[3]];
        return anchor < point && point < rival;
      })) return rows;
    }
  }
  if (!blockOrdinals && invalid.size < 2) return rows;
  // Keep the surface for the independent extension checks below.
  return echo ? rows.map(([id,word,label,index]) => [id,word,label,index,hints[id].row[3]]) :
    rows.map(([id]) => id);
}

// An echoed dictionary row may include both the ID and a longer literal.
// Only expand a numbered pseudonym or a grouped amount around that same
// source coordinate. In this encoding the final ordinal belongs to the ID.
function echoedMention(input, hints, sentences) {
  if (!Array.isArray(input) || input.length !== 5 || !Number.isSafeInteger(input[0])) return;
  const [id, word, label, index, nth] = input;
  const ref = hints[id]?.row;
  if (!ref || label !== ref[1] || index !== ref[2] || nth !== ref[3] || typeof word !== "string") return;
  if (word === ref[0]) return ref;
  const extension = label === "PERSON" && /^[\p{Script=Han}]某{1,2}$/u.test(ref[0]) &&
    word.startsWith(ref[0]) && /^\d{1,4}$/u.test(word.slice(ref[0].length));
  const grouped = label === "MONEY" && /^\d{1,3}(?:[,，]\d{3})+(?:\.\d+)?元$/u.test(word) &&
    word.endsWith(ref[0]);
  if (!extension && !grouped) return;
  const sentence = sentences[index].itemText;
  const wordLength = Array.from(word).length;
  const start = positions(sentence,ref[0])[nth] - (grouped ? wordLength - Array.from(ref[0]).length : 0);
  const local = positions(sentence,word).indexOf(start);
  if (local < 0) return;
  const chars = Array.from(sentence);
  if (extension && /\d/u.test(chars[start + wordLength] ?? "")) return;
  if (grouped && /\d/u.test(chars[start - 1] ?? "")) {
    // A numbered pseudonym can run into an amount. Require the same
    // complete name elsewhere, followed by an unambiguous boundary.
    const name = /[\p{Script=Han}]某{1,2}\d{1,4}$/u.exec(chars.slice(Math.max(0,start-7),start).join(""))?.[0];
    const nameLength = name ? Array.from(name).length : 0;
    if (!name || !sentences.some(s => positions(s.itemText,name).some(offset =>
      !/\d/u.test(Array.from(s.itemText)[offset + nameLength] ?? "")))) return;
  }
  return [word,label,index,local];
}

function selectionRows(rows, hints, sentences) {
  const known = id => Number.isSafeInteger(id) && Boolean(hints[id]);
  // Without a mention dictionary, a repeated leading sentence number is
  // unambiguous only across multiple sentences. Never reinterpret a real
  // candidate ID, including one that conflicts with the quoted text.
  if (!hints.length && rows.length>1 &&
      rows.every(r=>Array.isArray(r) && r.length===5 && Number.isSafeInteger(r[0]) &&
        typeof r[1]==="string" && sentences[r[0]]?.itemText.includes(r[1]) &&
        entityLabels.includes(r[2]) && Number.isSafeInteger(r[4]) && r[4]>=0) &&
      new Set(rows.map(r=>r[0])).size>1) {
    if (rows.every(r=>r[0]===r[3])) return rows.map(r=>r.slice(1));
    // A constant pair of zeroes carries no distinguishing occurrence.
    // Only accept it when each word is unique inside the leading sentence.
    if (rows.every(([index,word,,a,b])=>a===0 && b===0 &&
        positions(sentences[index].itemText,word).length===1))
      return rows.map(([index,word,label])=>[word,label,index,0]);
  }
  // Some providers echo [id, sentenceIndex, occurrence]. Validate the
  // entire echo, including both coordinates, before reducing it to an ID.
  if (rows.length && rows.every(r=>Array.isArray(r) && r.length===3 && known(r[0]) &&
      r[1]===hints[r[0]].row[2] && r[2]===hints[r[0]].row[3])) return rows.map(r=>r[0]);
  const literal = r => Array.isArray(r) && r.length === 4 && typeof r[0] === "string" &&
    entityLabels.includes(r[1]) && Number.isSafeInteger(r[2]) && sentences[r[2]] &&
    Number.isSafeInteger(r[3]) && r[3] >= 0 && positions(sentences[r[2]].itemText,r[0])[r[3]] !== undefined;
  // Some providers nest literal selections by sentence. Groups can skip
  // empty sentences, but must advance and agree with each child's index.
  if (rows.length > 1 && rows.every((group,i) => Array.isArray(group) && group.length &&
      group.every(r => literal(r) && r[2] === group[0][2]) &&
      (!i || group[0][2] > rows[i-1][0][2]))) return rows.flat();
  // [sentence, literal, label, ordinal] cannot be a dictionary ID tuple:
  // its third field is an entity class, never a sentence number.
  if (rows.length && rows.every(r => Array.isArray(r) && r.length === 4 && !entityLabels.includes(r[1]) &&
      literal([r[1],r[2],r[0],r[3]]))) return rows.map(([s,w,l,n]) => [w,l,s,n]);
  // [sentence, [id,label], ...] groups are unambiguous only when each
  // pair resolves to its stated sentence, dictionary type and source order.
  if (rows.length > 1 && rows.some(r => Array.isArray(r) && r.length > 2) &&
      rows.every((r,i) => Array.isArray(r) && r.length > 1 && Number.isSafeInteger(r[0]) &&
        (!i || r[0] > rows[i-1][0]) && r.slice(1).every(pair => Array.isArray(pair) &&
          pair.length === 2 && known(pair[0]) && hints[pair[0]].row[2] === r[0] &&
          hints[pair[0]].row[1] === pair[1]))) {
    const pairs = rows.flatMap(r => r.slice(1));
    if (pairs.every(([id],i) => !i || id > pairs[i-1][0])) return pairs;
  }
  // Some encoders wrap one list per sentence. A list of IDs must be
  // demonstrably different from a single [id, label] selection.
  if (rows.length === 1 && Array.isArray(rows[0]) && rows[0].some(known) &&
      rows[0].some(Array.isArray) && rows[0].every(r => known(r) ||
        (Array.isArray(r) && r.length === 4 && typeof r[0] === "string"))) return rows[0];
  if (rows.length > 1 && rows.some(r => Array.isArray(r) && r.length > 4) &&
      rows.every(group => Array.isArray(group) && group.length && group.every(known) &&
        group.every(id => hints[id].row[2] === hints[group[0]].row[2]))) {
    const flat = rows.flat();
    if (flat.every((id,i) => !i || flat[i-1] < id) && rows.every(([id],i) =>
      !i || hints[rows[i-1][0]].row[2] < hints[id].row[2])) return flat;
  }
  // A superfluous pair of brackets around two complete, consecutive
  // selections is distinct from [id, label]. Require the entire dictionary.
  if (hints.length && rows.some(r => Array.isArray(r) && r.length === 2 && Array.isArray(r[1]))) {
    const flat = rows.flatMap(r => Array.isArray(r) && r.length === 2 && Array.isArray(r[1]) ? r : [r]);
    if (flat.length === hints.length && flat.every((r,i) => r === i ||
        (Array.isArray(r) && r.length === 2 && r[0] === i && r[1] === hints[i].row[1]))) return flat;
  }
  return enumeratedLiterals(rows, hints, sentences) ?? repeatedSelection(rows, hints, sentences) ??
    indexedSelection(rows, hints, sentences);
}

// Detect a complete zero-based enumeration of *all* mentions in a
// sentence or of one type. Do not rewrite a valid conflicting position.
function literalOrdinals(rows, hints, sentences) {
  const groups = new Map(), corrected = new Map();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 4 || typeof row[0] !== "string" ||
        !Number.isSafeInteger(row[2]) || !sentences[row[2]]) continue;
    for (const key of [String(row[2]), row[2] + ":" + row[1]]) {
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
  }
  for (const group of groups.values()) {
    if (group.length < 3 || !group.every((row,i) => row[3] === i)) continue;
    const sentence = sentences[group[0][2]].itemText;
    const counts = new Map(), starts = new Map(), changes = [];
    for (const row of group) {
      const [word,label,index,nth] = row;
      if (!starts.has(word)) starts.set(word, positions(sentence,word));
      const hits = starts.get(word);
      const order = counts.get(word) ?? 0;
      counts.set(word, order + 1);
      let actual = order;
      if (hits.length > 1 && nth >= hits.length) {
        const matches = hints.filter(({row:r}) => r[0] === word && r[1] === label && r[2] === index);
        if (matches.length === 1) actual = matches[0].row[3];
        else if (group.filter(r => r[0] === word && r[1] === label).length !== hits.length) break;
      } else if (hits.length > 1 && nth !== order) break;
      const start = hits[actual];
      if (start === undefined || start <= (changes.at(-1)?.start ?? -1)) break;
      changes.push({row,start,actual});
    }
    if (changes.length === group.length) {
      for (const {row,actual} of changes) if (row[3] >= starts.get(row[0]).length)
        corrected.set(row, [...row.slice(0,3),actual]);
    }
  }
  return corrected;
}

/** Resolve a mention in the supplied sentence, or in the block for legacy
 * three-column rows. Only exact, unambiguous positions can enter a draft. */
export function groundEntities(rows, text, sentences, hints = [], fullSource = null) {
  requireValue(Array.isArray(rows), "missingLayer");
  const byScope = new Map(), globalStarts = new Map(), sentenceStarts = new Map();
  const errors = [], mentions = [], accepted = new Set();
  let contradictedNumber, canonicalMatches, omittedBareMoney=0;
  const labelRejectsWithLocalAnchor = [];
  let whollyUnanchoredLiteralRejects=0;
  const aliases = new Map([["PER", "PERSON"], ["LOC", "LOCATION"], ["ORG", "ORGANIZATION"], ["ORGANISATION", "ORGANIZATION"]]);
  const selections = selectionRows(rows, hints, sentences);
  const ordinals = literalOrdinals(selections, hints, sentences);
  const namedPeople=new Set(selections.filter(row=>Array.isArray(row) && row.length===4 &&
    row[1]==="PERSON" && typeof row[0]==="string" && /^[\p{Script=Han}]某(?:某|[甲乙丙丁]|\d{1,4})$/u.test(row[0]) &&
    sentences[row[2]] && positions(sentences[row[2]].itemText,row[0])[row[3]]!==undefined).map(row=>row[0]));
  for (const input of selections) {
    let row;
    try {
      row = ordinals.get(input) ?? echoedMention(input, hints, sentences) ?? repeatedName(input, hints, sentences, accepted) ??
        resolveEntity(input, hints, text);
      const id = Array.isArray(input) ? input[0] : input;
      if (Number.isSafeInteger(id) && hints[id]?.row[1] === row[1]) accepted.add(id);
    } catch (error) {
      if (!error.code) throw error;
      errors.push(error.code);
      continue;
    }
    const tuple = Array.isArray(row);
    if (!row || typeof row !== "object" || (tuple && (row.length < 2 || row.length > 4))) {
      errors.push("invalidItem");
      continue;
    }
    const itemText = tuple ? row[0] : row.itemText;
    const value = tuple ? row[1] : row.label;
    const name = typeof value === "string" ? value.trim().toUpperCase() : "";
    const label = name==="PROPN" && row===input && tuple && row.length===4 && namedPeople.has(itemText)
      ? "PERSON" : aliases.get(name) ?? name;
    if (!entityLabels.includes(label)) {
      // Do not trust an unknown type, even on valid source. Record only that
      // its exact independently generated local anchor is already available.
      if (row === input && tuple && row.length === 4 && typeof itemText === "string" &&
          typeof value === "string" && value.trim() && hints.some(h =>
          h.row[0] === itemText && h.row[2] === indexValue(row[2]) && h.row[3] === indexValue(row[3]))) {
        const index = indexValue(row[2]), nth = indexValue(row[3]);
        const sentence = sentences[index];
        if (sentence) {
          const scope = positions(text, sentence.itemText)[sentence.occurrence];
          const offset = positions(sentence.itemText, itemText)[nth];
          if (Number.isSafeInteger(scope) && Number.isSafeInteger(offset)) {
            const start = scope + offset;
            labelRejectsWithLocalAnchor.push([start, start + Array.from(itemText).length]);
          }
        }
      }
      errors.push("invalidLabel");
      continue;
    }
    if (typeof itemText !== "string" || !itemText.trim() || !itemText.isWellFormed()) {
      errors.push("invalidItem");
      continue;
    }
    if (label==="MONEY" && /^[0-9]{1,24}$/u.test(itemText)) {
      contradictedNumber??=contradictedBareMoney(text);
      if(contradictedNumber(itemText)){omittedBareMoney++;continue;}
    }
    const index = indexValue(tuple ? (row.length === 4 ? row[2] : undefined) : row.sentenceIndex);
    const sentence=Number.isSafeInteger(index) && sentences[index];
    // A canonically equivalent quote may be literal elsewhere. Honor the
    // supplied sentence first, but only when this nonliteral match is unique.
    if(row===input && sentence && !sentence.itemText.includes(itemText)){
      canonicalMatches??=canonicalEntityMatcher();
      const matches=canonicalMatches(sentence.itemText,itemText);
      if(matches.length>1){errors.push("ambiguousCanonicalEntity");continue;}
      if(matches.length===1){
        const {word,start}=matches[0];
        if(!sentenceStarts.has(index))
          sentenceStarts.set(index,positions(text,sentence.itemText)[sentence.occurrence]);
        if(!globalStarts.has(word)) globalStarts.set(word,positions(text,word));
        const occurrence=globalStarts.get(word).indexOf(sentenceStarts.get(index)+start);
        if(occurrence<0){errors.push("sourceMismatch");continue;}
        mentions.push({itemText:word,label,occurrence});
        continue;
      }
    }
    if (!globalStarts.has(itemText)) globalStarts.set(itemText, positions(text, itemText));
    const starts = globalStarts.get(itemText);
    if (!starts.length) {
      errors.push("sourceMismatch");
      // A hybrid caller may ask whether a rejected literal is wholly absent
      // from the original document, rather than merely outside this chunk
      // or linked to the wrong occurrence. Never reinterpret IDs, invalid
      // labels/ordinals, malformed evidence or canonical-equivalent strings.
      const nth=indexValue(tuple?row[row.length===4?3:2]:undefined);
      if (typeof fullSource==="string" && fullSource.length<=4096 && row===input &&
          tuple && (row.length===3 || row.length===4 && sentence) &&
          nth===0 && Array.from(itemText).length<=128 && !positions(fullSource,itemText).length) {
        canonicalMatches??=canonicalEntityMatcher();
        if (!canonicalMatches(fullSource,itemText).length) whollyUnanchoredLiteralRejects++;
      }
      continue;
    }
    const occurrence = indexValue(tuple ? row[row.length === 4 ? 3 : 2] : row.occurrence);
    const mention = { itemText, label, occurrence };
    mentions.push(mention);
    if (starts.length === 1) {
      mention.occurrence = 0;
      continue;
    }
    const key = JSON.stringify([itemText, index ?? null]);
    if (index !== undefined && (!Number.isSafeInteger(index) || !sentences[index])) {
      errors.push("invalidSentenceIndex");
      mention.occurrence = null;
      continue;
    }
    if (!byScope.has(key)) {
      let indexes;
      if (index === undefined) {
        indexes = starts.map((_, i) => i);
      } else {
        const sentence = sentences[index];
        if (!sentenceStarts.has(index))
          sentenceStarts.set(index, positions(text, sentence.itemText)[sentence.occurrence]);
        const start = sentenceStarts.get(index);
        indexes = positions(sentence.itemText, itemText).map(offset => starts.indexOf(start + offset));
      }
      byScope.set(key, { indexes, group: [], pinned: false });
    }
    const scope = byScope.get(key);
    // Literal rows pass through unchanged. Resolved IDs carry a verified
    // zero-based occurrence; never shift them to fix a different row.
    if (row !== input) scope.pinned = true;
    scope.group.push(mention);
  }
  let chars;
  for (const { indexes, group, pinned } of byScope.values()) {
    // A lone 1 may refer to the second mention. Only a full permutation
    // of 1..N justifies converting from one-based indexes.
    const count = indexes.length;
    const oneBased = !pinned && group.length === count && new Set(group.map(m => m.occurrence)).size === count &&
      group.every(m => Number.isInteger(m.occurrence) && m.occurrence >= 1 && m.occurrence <= count);
    // A complete, consistently typed list for one numbered pseudonym can
    // contain a skipped or global index. Its full set of spans is unique.
    // Never infer a subset or reinterpret pinned references.
    const exhaustive = !pinned && count>1 && count===group.length &&
      new Set(group.map(m=>m.occurrence)).size===count &&
      group.every(m=>m.label==="PERSON" && /^[\p{Script=Han}]某(?:某|[甲乙丙丁]|\d{1,4})$/u.test(m.itemText) &&
        Number.isSafeInteger(m.occurrence) && m.occurrence>=0) &&
      indexes.every(j=>{
        chars??=Array.from(text);
        const end=globalStarts.get(group[0].itemText)[j]+Array.from(group[0].itemText).length;
        return !/[某甲乙丙丁\d０-９]/u.test(chars[end]??"");
      });
    for (const [ordinal,mention] of group.entries()) {
      const n = mention.occurrence;
      const index = count === 1 ? 0 : exhaustive ? ordinal : Number.isInteger(n) ? n - Number(oneBased) : -1;
      if (!(indexes[index] >= 0)) {
        errors.push("invalidOccurrence");
        mention.occurrence = null;
      } else mention.occurrence = indexes[index];
    }
  }
  const seen = new Set();
  const raw = mentions.filter(item => {
    if (item.occurrence === null) return false;
    const key = JSON.stringify(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if(!raw.length) while(omittedBareMoney-- > 0) errors.push("invalidBareMoney");
  const issues = {};
  for (const code of errors) issues[code] = (issues[code] ?? 0) + 1;
  return { raw, error: errors[0], rejected: errors.length, issues, labelRejectsWithLocalAnchor, ...(fullSource!==null && {whollyUnanchoredLiteralRejects}) };
}

// Short sentence-index tuples save repeated JSON keys. Expand before the
// same sentence, reference and span checks used for object responses.
export function expandEvidenceTuple(task, item) {
  if (!Array.isArray(item)) return item;
  requireValue(item.length === (task === "relations" ? 4 : 3), "invalidEvidenceTuple");
  const [sentenceIndex, label, value, object] = item;
  return task === "relations" ? { sentenceIndex, label, subject: value, object }
    : { sentenceIndex, label, roles: value };
}

export function normalizeEventRoles(roles) {
  requireValue(roles && !Array.isArray(roles) && typeof roles === "object", "invalidRoles");
  return Object.fromEntries(Object.entries(roles).map(([key, value]) => {
    const values = Array.isArray(value) ? value : [value];
    requireValue(values.every(v => typeof v === "string" || Number.isSafeInteger(v) ||
      (v && typeof v === "object" && !Array.isArray(v))), "invalidRole");
    return [key, values];
  }));
}

export function normalizePos(word, tag, preserveModelSymbols = false) {
  if (preserveModelSymbols && explicitModelSymbol(word,tag)) return "SYM";
  const label = typeof tag === "string" ? tag.trim().toUpperCase() : "";
  if (/^\p{P}$/u.test(word)) return "PUNCT";
  if ((label==="ORGANIZATION" && /(?:事务所|服务所|大学|公司|法院|银行|医院|研究院)$/u.test(word) ||
       label==="LOCATION" && /(?:省|市|县|镇|区|乡|村)$/u.test(word)) && Array.from(word).length>=3)
    return "PROPN";
  if (label === "TIME" && /^(?:凌晨|早晨|早上|上午|中午|下午|晚上|夜间|午夜|今天|昨日|昨天|明天|近日)$/u.test(word))
    return "NOUN";
  // Unambiguous alternatives only. Unknown and ambiguous tags still fail validation.
  return posAliases.get(label) ?? label;
}
const posAliases = new Map([
  ["名词","NOUN"], ["专有名词","PROPN"], ["动词","VERB"], ["介词","ADP"], ["代词","PRON"], ["数词","NUM"], ["副词","ADV"], ["形容词","ADJ"],
  ["NN", "NOUN"], ["NR", "PROPN"], ["VV", "VERB"], ["JJ", "ADJ"],
  ["AD", "ADV"], ["PN", "PRON"], ["CD", "NUM"], ["PROPER_NOUN", "PROPN"],
]);

/** Resolve explicit role locations. A sentence-scoped reference must match
 * exactly one mention there; otherwise leave the layer for review. */
export function roleReference(role, sentences, text) {
  if (!role || typeof role !== "object" || Array.isArray(role)) return role;
  const { itemText, occurrence, occurrences, sentenceIndex } = role;
  const supplied = [occurrence, occurrences, sentenceIndex].filter(value => value !== undefined);
  requireValue(supplied.length === 1, "invalidRoleOccurrence");
  if (sentenceIndex !== undefined) {
    const index = indexValue(sentenceIndex);
    const sentence = sentences[index];
    requireValue(Number.isInteger(index) && sentence, "invalidSentenceIndex");
    const local = positions(sentence.itemText, itemText);
    requireValue(local.length === 1, "ambiguousRole");
    const start = positions(text, sentence.itemText)[sentence.occurrence] + local[0];
    return { itemText, occurrences: [positions(text, itemText).indexOf(start)] };
  }
  const indexes = occurrence !== undefined ? [occurrence] : occurrences;
  requireValue(Array.isArray(indexes), "invalidRoleOccurrence");
  return { itemText, occurrences: indexes.map(indexValue) };
}
