// Only complete, separately segmented metadata can be omitted. Do not turn
// an unanswered question, a number or an invalid date into a neutral label.
export function structuralSentence(value) {
  if (/^[。，、,；;：:（）()【】「」『』“”‘’]+$/u.test(value)) return true;
  const date = /^(\d{4})年(\d{1,2})月(\d{1,2})日[。；;）】」』”’]*$/u.exec(value);
  if (!date) return false;
  const [year, month, day] = date.slice(1).map(Number);
  return year >= 1000 && month >= 1 && month <= 12 && day >= 1 &&
    day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}
