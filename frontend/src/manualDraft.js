import { sourcePositions } from "./annotationPresentation.js";

/** Inline cancel, dialog close and navigation must protect the same edits. */
export function sourceDraftChanged(editor) {
  return editor.title !== editor.originalTitle || editor.text !== editor.originalText;
}

/** Only capture the affected layer and its dependants, never the whole document. */
export function captureEdit(layers, task, group=[task]) {
  const keys = [...new Set(group.flatMap(key=>key==="segmentation"?[key,"pos"]:[key]))];
  return {
    task,
    entries: keys.map(key => [key, layers[key] ? JSON.stringify(layers[key]) : null]),
  };
}

/** Return the inverse edit for redo, preserving absent vs explicitly empty layers. */
export function restoreEdit(layers, edit) {
  const inverse = captureEdit(layers, edit.task, edit.entries.map(([key])=>key));
  for (const [key, value] of edit.entries) {
    if (value === null) delete layers[key];
    else layers[key] = JSON.parse(value);
  }
  return inverse;
}

/** Follow the server's punctuation split, so POS rows refer to the saved tokens. */
export function parseWords(text, input) {
  const source = Array.from(text);
  let cursor = 0;
  const words = [];
  const skipSpace = () => {
    while (cursor < source.length && /\s/u.test(source[cursor])) cursor++;
  };
  for (const [index, line] of input.split(/\r?\n/).entries()) {
    if (!line) continue;
    if (/\s/u.test(line)) return { error: `第 ${index + 1} 行含空白，请每行只填一个词。` };
    skipSpace();
    for (const char of line) {
      if (source[cursor] !== char)
        return { error: `第 ${index + 1} 行与原文第 ${cursor + 1} 字不符。` };
      cursor++;
    }
    for (const itemText of line.match(/[^\p{P}]+|\p{P}/gu)) words.push({ itemText });
  }
  skipSpace();
  if (!words.length || cursor !== source.length)
    return { error: `请从原文第 ${cursor + 1} 字起补全分词。` };
  return { words };
}

/** Entities target one occurrence. Keywords apply to every exact match. */
export function selectedItem(text, range, task, label, items = []) {
  const starts = sourcePositions(text, range.text);
  const occurrence = starts.indexOf(range.start);
  if (!range.text.trim() || occurrence < 0 || range.end !== range.start + Array.from(range.text).length)
    return { error: "选区与原文不符，请重新划选。" };
  const keyword = task === "keywords";
  if (items.some(item => item.itemText === range.text &&
      (keyword || (item.label === label && (item.occurrence ?? 0) === occurrence))))
    return { error: "已存在相同标注。" };
  if (keyword && items.length >= 10) return { error: "关键词最多 10 个，请先移除一项。" };
  return {
    item: keyword ? { itemText: range.text } : { itemText: range.text, label, occurrence },
    scope: keyword ? `全文 ${starts.length} 处` : `第 ${occurrence + 1} / ${starts.length} 处`,
  };
}

export function rawFromLayers(layers, text) {
  const raw = {};
  for (const [task, layer] of Object.entries(layers)) {
    if (layer.status !== "success") continue;
    raw[task] = layer.result.items.map((item, index) => {
      if (task === "pos") return { tokenIndex: index, label: item.label };
      if (task === "ner")
        return {
          itemText: item.itemText,
          label: item.label,
          occurrence: sourcePositions(text, item.itemText).indexOf(
            item.spans[0].start,
          ),
        };
      if (!["segmentation", "keywords"].includes(task)) {
        const raw = {
          itemText: item.itemText,
          occurrence: sourcePositions(text, item.itemText).indexOf(
            item.spans[0].start,
          ),
        };
        if (item.label) raw.label = item.label;
        if (task === "relations")
          for (const role of ["subject", "object"])
            raw[role] = {
              itemText: item[role].itemText,
              occurrences: item[role].spans.map((span) =>
                sourcePositions(text, item[role].itemText).indexOf(
                  span.start,
                ),
              ),
            };
        if (task === "events")
          raw.roles = Object.fromEntries(
            Object.entries(item.roles).map(([role, entries]) => [
              role,
              entries.map((entry) => ({
                itemText: entry.itemText,
                occurrences: entry.spans.map((span) =>
                  sourcePositions(text, entry.itemText).indexOf(
                    span.start,
                  ),
                ),
              })),
            ]),
          );
        if (task === "errors") {
          raw.suggestion = item.suggestion;
          raw.explanation = item.explanation;
        }
        return raw;
      }
      return { itemText: item.itemText };
    });
  }
  return raw;
}
