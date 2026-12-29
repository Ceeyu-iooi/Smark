// Numeric features only. The trainer never needs to save words or document IDs.
export function nameSignals(word, suffix) {
  return [1,word.length/8,+/某|×|＊/u.test(word),+/[甲乙丙丁]$/u.test(word),
    +/\d$/u.test(word),+/(公司|事务所|法院|银行)$/u.test(word),
    +/^[，,][男女]/u.test(suffix),+/^[，,。；;、（(]/u.test(suffix),
    +/^(诉称|辩称|提出|主张|称)/u.test(suffix),+/^(?:的|与|和|向|系|认为|请求)/u.test(word),
    +/^[\p{Script=Han}]{2,3}$/u.test(word),+/^[\p{Script=Han}]+某/u.test(word)];
}
