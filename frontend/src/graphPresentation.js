// Only the extractor's explicit label carries a source. A name or a word in the
// evidence is never enough to turn a party's argument into a court finding.
const judgmentSources = new Map([
  ["原告主张", ["主张", "amber", "原告的说法，不代表法院认定。"]],
  ["被告抗辩", ["抗辩", "organization", "被告的答辩，不代表法院采纳。"]],
  ["公诉指控", ["指控", "amber", "指控不等于定罪。"]],
  ["辩护意见", ["辩护", "organization", "辩护方的意见，不代表法院采纳。"]],
  ["上诉请求", ["上诉", "amber", "上诉请求不等于二审结果。"]],
  ["举证材料", ["材料", "organization", "材料所载内容不代表法院采信。"]],
  ["法院查明", ["查明", "teal", "查明的事实以对应原文为准。"]],
  ["法院认定", ["认定", "teal", "认定范围以对应原文为准。"]],
  ["裁判结果", ["裁判", "blue", "裁判内容不代表已经履行。"]],
  ["诉讼程序", ["程序", "blue", "程序记录不代表实体认定，未到庭不等于承认。"]],
]);

/** Index individual evidence, not aggregated links (one pair can have conflicting accounts). */
export function judgmentIndex(records, task) {
  const byId = new Map(), counts = new Map();
  for (const { label, itemId } of records) {
    if (!itemId || typeof label !== "string") continue;
    let source;
    if (task === "relations" && label === "诉讼身份") {
      source = { name: label, short: "身份", tone: "blue", note: "文书中的身份称谓不代表责任认定。" };
    } else {
      const [name, action, extra] = label.split("·", 3);
      if (!judgmentSources.has(name) || !action || action !== action.trim() || extra !== undefined) continue;
      const [short, tone, note] = judgmentSources.get(name);
      source = { name, short, tone, note };
    }
    byId.set(itemId, source);
    if (!counts.has(source.name)) counts.set(source.name, { ...source, count: 0 });
    counts.get(source.name).count++;
  }
  return { byId, sources: [...counts.values()] };
}

/** The SVG truncates long edge captions. Never show the first source as if it covered every record. */
export function judgmentLink(edge, byId) {
  if (!byId.size) return {};
  const categories = new Set(), labels = new Map();
  for (const { itemId, label } of edge.records) {
    const source = byId.get(itemId);
    categories.add(source?.short);
    if (!labels.has(label)) labels.set(label, { label, tone: source?.tone || "blue", count: 0 });
    labels.get(label).count++;
  }
  if (categories.size === 1 && categories.has(undefined)) return {};
  const mixed = categories.size > 2 || categories.has(undefined);
  return {
    caption: mixed ? "多类标注" : categories.size === 2 ? [...categories].join("/") : edge.label,
    badges: [...labels.values()],
  };
}

/** Multiple explicit introductions can share a node name without resolving who is who. */
export function judgmentSharedNames(relations) {
  const names = new Map();
  for (const relation of relations) {
    if (relation.label !== "诉讼身份") continue;
    const name = relation.subject?.itemText, role = relation.object?.itemText;
    if (!name || !role) continue;
    if (!names.has(name)) names.set(name, { roles: new Set(), spans: new Set() });
    const mentions = names.get(name);
    mentions.roles.add(role);
    for (const { start, end } of relation.subject.spans || [])
      if (Number.isInteger(start) && Number.isInteger(end) && end > start)
        mentions.spans.add(start + ":" + end);
  }
  return new Set([...names].filter(([, { roles, spans }]) => roles.size > 1 || spans.size > 1)
    .map(([name]) => name));
}

/** Group opposite directions into one visual link while retaining every evidence record. */
export function groupRelationships(relations) {
  const groups = new Map();
  for (const item of relations) {
    const key = JSON.stringify([item.subject.itemText, item.object.itemText].sort());
    if (!groups.has(key)) groups.set(key, { ...item, records: [] });
    groups.get(key).records.push(item);
  }
  return [...groups.values()];
}

/** Draw the two directions separately, but fold repeated evidence for each direction.
 * Both links remain traversable by the viewer. The labels never replace the full record list. */
export function directedRelationships(relations) {
  return groupRelationships(relations).flatMap(pair => {
    const from = pair.subject.itemText;
    return [true, false].flatMap(forward => {
      const records = pair.records.filter(record => (record.subject.itemText === from) === forward);
      if (!records.length) return [];
      const labels = [...new Set(records.map(item => item.label).filter(Boolean))];
      return [{ ...records[0], records, label: labels.join("、") || "关联" }];
    });
  });
}

/** Same literal names share a display node, never a claim of resolved identity. */
export function relationshipGraph(relations = [], entities = [], text = "") {
  const nodes = new Map();
  const chars = Array.isArray(text) ? text : Array.from(text || "");
  function add(name, entity = null) {
    if (!name) return;
    if (!nodes.has(name))
      nodes.set(name, {
        id: name,
        name,
        label: entity?.label || "",
        evidence: [],
        count: 0,
        facts: [],
      });
    const node = nodes.get(name);
    if (entity) {
      node.label ||= entity.label;
      node.count += entity.spans?.length || 0;
      for (const span of entity.spans || []) {
        if (span.start < 0 || span.end > chars.length || span.end <= span.start) continue;
        let start = span.start,
          end = span.end;
        while (start > 0 && !/[。！？\n]/u.test(chars[start - 1])) start--;
        while (end < chars.length && !/[。！？\n]/u.test(chars[end])) end++;
        const evidence = chars
          .slice(start, Math.min(end + 1, chars.length))
          .join("");
        if (evidence && !node.evidence.includes(evidence))
          node.evidence.push(evidence);
      }
    }
  }
  entities
    .filter((item) => item.label === "PERSON")
    .forEach((item) => add(item.itemText, item));
  for (const relation of relations) {
    for (const endpoint of [relation.subject, relation.object]) {
      const name = endpoint?.itemText;
      add(name);
      if (
        nodes.has(name) &&
        !nodes.get(name).evidence.includes(relation.itemText)
      )
        nodes.get(name).evidence.push(relation.itemText);
    }
    const subject = nodes.get(relation.subject?.itemText),
      object = nodes.get(relation.object?.itemText);
    if (subject && object) {
      subject.facts.push({
        text: `${relation.label} → ${relation.object.itemText}`,
        itemId: relation.itemId,
      });
      if (subject !== object) object.facts.push({
        text: `${relation.label} ← ${relation.subject.itemText}`,
        itemId: relation.itemId,
      });
    }
  }
  for (const item of entities.filter((item) => item.label !== "PERSON"))
    if (nodes.has(item.itemText)) add(item.itemText, item);
  return {
    nodes: [...nodes.values()],
    edges: relations.filter(
      (item) =>
        nodes.has(item.subject?.itemText) && nodes.has(item.object?.itemText),
    ),
  };
}

/** Undated events stay visible; date labels never imply a guessed year. */
export function eventTime(item) {
  const value = (item.roles?.time || [])
    .map((entry) => entry.itemText)
    .join("、");
  // Do not pick the first date of a range, an impossible day or a relative date.
  const match = value.trim().match(
    /^(\d{4})(?:年(\d{1,2})月(\d{1,2})[日号]?|([-/.])(\d{1,2})\4(\d{1,2}))(.*)$/u,
  );
  const time = /^[ T]?(?:凌晨|上午|下午|晚上|中午)?(?:[01]?\d|2[0-3])(?:[:：][0-5]\d(?:[:：][0-5]\d)?|[时点](?:[0-5]?\d分)?)$/u;
  if (!match || (match[7] && (!time.test(match[7]) || (/^\d/u.test(match[7]) && !/[日号]/u.test(value)))))
    return { value: value || "时间未标明", timestamp: null };
  const y = Number(match[1]), m = Number(match[2] || match[5]), d = Number(match[3] || match[6]),
    date = new Date(Date.UTC(y, m - 1, d));
  return {
    value,
    timestamp:
      date.getUTCFullYear() === y &&
      date.getUTCMonth() === m - 1 &&
      date.getUTCDate() === d
        ? date.getTime()
        : null,
  };
}

/** A date is evidence; an insertion point is not. Keep each undated passage next to its
 * preceding dated passage in reading order; introductory passages stay before their first anchor.
 * Sorting the anchor groups handles flashbacks without assigning a timestamp to their neighbours. */
export function orderedEvents(items) {
  const source=items.map((item,index)=>({item,index,...eventTime(item)})).sort((a,b)=>
    (a.item.spans?.[0]?.start ?? Infinity)-(b.item.spans?.[0]?.start ?? Infinity) || a.index-b.index);
  const anchors=[], intro=[];
  for(const entry of source) {
    if(entry.timestamp!==null) anchors.push({head:entry,before:[],after:[]});
    else if(anchors.length) anchors.at(-1).after.push(entry);
    else intro.push(entry);
  }
  if(!anchors.length) return intro;
  anchors[0].before=intro;
  anchors.sort((a,b)=>a.head.timestamp-b.head.timestamp);
  return anchors.flatMap(({before,head,after})=>[...before,head,...after]);
}

export function eventSequenceLinks(entries) {
  return entries.slice(1).map(({timestamp},i)=>{
    const previous=entries[i].timestamp, readingOrder=timestamp===null || previous===null;
    const sameDay=!readingOrder && previous===timestamp;
    return {id:"sequence-"+i,from:"event-"+i,to:"event-"+(i+1),sameDay,readingOrder,
      label:readingOrder?"原文叙事顺序":sameDay?"同日 · 按原文排列":"日期先后"};
  });
}

const contextStop = /^[。！？!?\r\n]$/u;
const contextCloser = /^[”’」』》）】"']$/u;
const contextLimit = 160;

/** A read-only excerpt, expanded only within nearby source sentence bounds.
 * Position is authoritative; never search for a matching quote or derive one
 * from the actors. The provenance of neighbouring words is not interpreted. */
export function assertionSourceContext(chars, item) {
  if (!Array.isArray(chars) || !Array.isArray(item?.spans) || item.spans.length !== 1 ||
      typeof item.itemText !== "string" || !item.itemText.trim()) return null;
  const {start, end} = item.spans[0] ?? {};
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > chars.length ||
      end <= start || end-start > contextLimit || chars.slice(start,end).join("") !== item.itemText) return null;
  let left=start, right=end;
  while (left > 0 && right-left < contextLimit && !contextStop.test(chars[left-1])) left--;
  if (left > 0 && !contextStop.test(chars[left-1])) return null;
  // A citation that already ends a sentence must not pull in the next one
  // just because the start of its evidence was a shorter phrase.
  let last=end-1;
  while (last>=start && (contextCloser.test(chars[last]) || /^[ \t]$/u.test(chars[last]))) last--;
  const ended=last>=start && contextStop.test(chars[last]);
  if (!ended) {
    while (right < chars.length && right-left < contextLimit && !contextStop.test(chars[right])) right++;
    if (right < chars.length && !contextStop.test(chars[right])) return null;
    if (right < chars.length && !/^[\r\n]$/u.test(chars[right]) && right-left < contextLimit) right++;
  }
  while (right < chars.length && right-left < contextLimit && contextCloser.test(chars[right])) right++;
  const prefix=chars.slice(left,start).join(""), suffix=chars.slice(end,right).join("");
  return /[\p{L}\p{N}]/u.test(prefix+suffix)
    ? {prefix, quote:item.itemText, suffix} : null;
}

/** One neighbouring sentence on each side, sliced from original code points. */
export function eventContext(text, item) {
  const chars = Array.isArray(text) ? text : Array.from(text || ""),
    span = item.spans?.[0];
  if (!span) return item.itemText;
  let start = span.start,
    end = span.end,
    boundaries = 0;
  while (start > 0 && boundaries < 2) {
    start--;
    if (/[。！？\n]/u.test(chars[start])) boundaries++;
  }
  if (boundaries === 2) start++;
  boundaries = 0;
  while (end < chars.length && boundaries < 2) {
    if (/[。！？\n]/u.test(chars[end])) boundaries++;
    end++;
  }
  return chars.slice(start, end).join("");
}
