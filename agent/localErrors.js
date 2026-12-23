import {boundedLiteralSpans} from './localReviewScope.mjs';
import {spellingCandidates} from "./localSpelling.js";
import { convertItems, positions, requireValue } from "./contract.js";
import { parseSourceBlocks } from "./localReviewSourceBlocks.mjs";

// Only fixed expressions; no one-character substitution table. In particular,
// 的/地/得, 在/再 and names require evidence this pass does not have.
const spellings = new Map([
  ["履行义勿", "履行义务"], ["诉讼请球", "诉讼请求"],
  ["自始至中", "自始至终"],
  ["一但发生", "一旦发生"], ["不记其数", "不计其数"], ["莫明其妙", "莫名其妙"],
  ["一如即往", "一如既往"], ["既往不究", "既往不咎"], ["谈笑风声", "谈笑风生"],
  ["再接再励", "再接再厉"], ["迫不急待", "迫不及待"], ["按步就班", "按部就班"],
  ["一愁莫展", "一筹莫展"], ["名列前矛", "名列前茅"], ["甘败下风", "甘拜下风"],
  ["出人投地", "出人头地"], ["一如既住", "一如既往"], ["兴高彩烈", "兴高采烈"],
  ["不径而走", "不胫而走"], ["自暴自气", "自暴自弃"], ["明辩是非", "明辨是非"],
  ["走头无路", "走投无路"], ["蛛丝蚂迹", "蛛丝马迹"], ["责无旁代", "责无旁贷"],
  ["迫在眉捷", "迫在眉睫"], ["相形见拙", "相形见绌"], ["滥芋充数", "滥竽充数"],
]);
const duplicates = new Set([
  "上述", "依照", "按照", "根据", "本院", "现已", "收到",
  "已经", "正在", "必须", "应当", "因此", "由于", "因为", "以及",
]);
const phrases = ["诉讼请求", "事实与理由", "应当按照", "本院认为", "人民法院",
  "人民币", "申请人", "被申请人", "委托代理人"];
const protectedPairs = new Map([
  ["“", "”"], ["‘", "’"], ["「", "」"], ["『", "』"], ["《", "》"], ["〈", "〉"],
  ['"', '"'], ["'", "'"],
]);
const quotedContext = /错别字|误写|误作|写成|错字|错例|反例|错句|原样|字样|例句|例词|误用|原句|词条|词例|网名|昵称|笔名|用户名|品牌名|商标|店名|书名|账号名/u;
const codeLine = /(?:https?|ftp):\/\/|www\.|[{}<>]|(?:^|\s)(?:const|let|var|def|import|function)\s|[A-Z]:[\\/]|\|/iu;
const han = /^\p{Script=Han}$/u;

// Simple Markdown web links are opaque. Keep the older whole-line
// abstention if any other link-like syntax survives the conservative parse.
function simpleWebLinks(line) {
  if (line.length > 8192 || /^ {4}|^\t/u.test(line) || !line.includes("](") || /[`<>]/u.test(line)) return null;
  const ranges = [];
  let tail = 0, outside = "", codePoints = 0;
  for (const m of line.matchAll(/\[[^\[\]\\]{1,256}\]\(https?:\/\/[a-z\d](?:[a-z\d.-]*[a-z\d])?(?::\d{1,5})?(?:[/?#][^\s()[\]<>"'\\]{0,1024})?\)/giu)) {
    if (m.index > 0 && /[!\\]/u.test(line[m.index - 1])) return null;
    const plain = line.slice(tail, m.index);
    outside += plain + " ";
    codePoints += Array.from(plain).length;
    const end = codePoints + Array.from(m[0]).length;
    ranges.push([codePoints, end]);
    codePoints = end;
    tail = m.index + m[0].length;
  }
  outside += line.slice(tail);
  return ranges.length && !/[\[\]]/u.test(outside) && !codeLine.test(outside) ? ranges : null;
}

// Scan the original code points, not a stripped or normalized copy. Excluded
// quotes still count toward occurrence indices elsewhere in the document.
function proseMask(chars) {
  const mask = new Uint8Array(chars.length), stack = [];
  let fence = "", inlineWidth = 0;
  for (let start = 0; start < chars.length;) {
    let end = start;
    while (end < chars.length && chars[end] !== "\n" && chars[end] !== "\r") end++;
    const line = chars.slice(start, end).join("");
    const match = line.match(/^\s*(`{3,}|~{3,})(.*)$/u);
    const marker = match?.[1];
    const opensFence = marker && (marker[0] !== "`" || !match[2].includes("`"));
    if (fence || (!inlineWidth && opensFence)) {
      if (!fence) fence = marker;
      else if (marker?.[0] === fence[0] && marker.length >= fence.length && !match[2].trim()) fence = "";
    } else {
      const isCode = codeLine.test(line);
      const links = isCode && !inlineWidth ? simpleWebLinks(line) : null;
      const inspect = !quotedContext.test(line) && (!isCode || links !== null);
      let link = 0;
      for (let i = start; i < end; i++) {
        if (links && i - start === links[link]?.[0]) {
          i = start + links[link++][1] - 1;
          continue;
        }
        const c = chars[i];
        // Inline literal delimiters close only at the same run width.
        // Never toggle quotation state from text inside a literal span.
        if (c === "`") {
          let j = i + 1;
          while (j < end && chars[j] === "`") j++;
          const width = j - i;
          if (inlineWidth) {
            if (inlineWidth === width) inlineWidth = 0;
          } else {
            let prev = i - 1;
            while (prev >= start && chars[prev] === "\\") prev--;
            const escapedFirst = (i - prev - 1) % 2;
            inlineWidth = width - escapedFirst;
          }
          i = j - 1;
          continue;
        }
        if (inlineWidth) continue;
        if (c === "'" && /[A-Za-z]/u.test(chars[i-1] ?? "") && /[A-Za-z]/u.test(chars[i+1] ?? "")) continue;
        if (c === stack.at(-1)) stack.pop();
        else if (protectedPairs.has(c)) stack.push(protectedPairs.get(c));
        else if (!stack.length && inspect) mask[i] = 1;
      }
    }
    start = end + 1;
  }
  // Share explicitly typed literal scopes with structural semantic review.
  // Do not exclude schedules, bibliography, metadata or ordinary source.
  let markdownQuote = false;
  for (const row of parseSourceBlocks(chars)) {
    if (row.kind === 'blank') markdownQuote = false;
    if (row.context === 'quoted' && row.body.startsWith('>')) markdownQuote = true;
    if (row.kind === 'opaque' && (row.context === 'literal' || (markdownQuote && row.context === 'quoted')))
      mask.fill(0,row.start,row.end);
  }
  for(const row of boundedLiteralSpans(chars))mask.fill(0,row.start,row.end);
  return mask;
}

// Restrict OCR/IME confusions to a lexical context. Never rewrite bare 幺,
// phone numbers, proper names, quoted strings or snippets of source code.
const confusions = new Map([
  ["什幺","什么"],["怎幺","怎么"],["那幺","那么"],["这幺","这么"],
  ["多幺","多么"],["要幺","要么"],["以经","已经"],["因该","应该"],
  ["已经经","已经"],["正在在","正在"],
]);
function contextual(chars,i) {
  const before=chars.slice(Math.max(0,i-4),i).join("");
  const view=chars.slice(i,i+9).join("");
  if (/(?:叫|名为|姓|编号|简称|名叫|读作|写成|称为)$/u.test(before)) return;
  // Complement of degree and adverbial modifier require both left and
  // right context. Do not normalize an unanchored particle or proper noun.
  if (view[0]==="的" && /(?:跑|走|说|唱|写|画|学|做|吃|睡|玩|笑|过|考|讲|看|听)$/u.test(before) &&
      /^(?:很|非常|特别|真|太|比较|相当)(?:快|慢|清楚|好|差|认真|开心|高兴|香|熟练|流利|漂亮|精彩|仔细|早|晚|远|近|累|响)(?:了|啊|呢|吧)?(?:[，。！？!?,；;]|$)/u.test(view.slice(1)))
    return ["TYPO",1,"得","动词后的程度补语通常用“得”，请结合原句核对。"];
  if (/^[的得]/u.test(view) && /(?:认真|仔细|努力|积极|耐心|高兴|开心|慢慢|静静|轻轻|默默|不断|顺利|清楚|迅速|热情|用心|勇敢|安静|快乐)$/u.test(before) &&
      /^(?:学习|练习|解释|回答|完成|走了|说了|跑了|离开|写下|处理|思考|检查|看着|听着|参加|提高|进步|帮助|解决|合作|分析|观察|阅读|讨论|支持|面对)/u.test(view.slice(1)) &&
      !/^(?:是|有|一个|这种|对于|对|通过)/u.test(before) && !/^(?:学习|练习|检查|讨论|阅读|回答)(?:态度|方式|方法|过程|计划|结果|很|是|的|中|让|使)/u.test(view.slice(1)))
    return ["TYPO",1,"地","前面的词语可能在修饰后面的动作，建议核对副词标记。"];
  for (const n of [3,2]) {
    const word=view.slice(0,n), fix=confusions.get(word);
    if (!fix || fix===word || word.length!==n) continue;
    const next=view.slice(n);
    if (word.endsWith("幺")) {
      if (/^[幺零〇一二两三四五六七八九十\d]|^(?:妹|儿|女|弟|叔|舅|姨|鸡|号|姓|牌|字)/u.test(next)) continue;
    } else if (word==="以经" || word==="因该") {
      if (!/^(?:是|有|在|不|没|把|将|去|来|知道|了解|注意|考虑|完成|收到|开始|结束|准备|提交|到达|到家|回家|离开|通过|进行|发现|学习|工作|更新|解决)/u.test(next) ||
          /(?:可|所|原|仍|正|也|就|应|得|足|难|予|是)$/u.test(before)) continue;
    } else if (!/^(?:开始|完成|结束|准备|办理|提交|处理|执行|进行|研究|工作|学习|登记|审核|检查|修复|更新|接收|阅读)/u.test(next)) continue;
    return ["TYPO",n,fix,"疑似输入或字形混淆，请结合上下文核对。"];
  }
}
function correction(chars, i, localOnly) {
  const a = chars[i], b = chars[i+1];
  if ("，、；：。".includes(a) && a === b) {
    const before = chars[i-1], after = chars[i+2];
    if (!han.test(before) || !(han.test(after) || (a === "。" && (!after || /\s/u.test(after))))) return;
    if (a === "。" && "啊呀哎嗯哦唉吧嘛呢啦哇哈诶哟吗么".includes(before)) return;
    return ["PUNCTUATION", 2, a, "相同标点连续出现两次，建议保留一个。"];
  }
  if (!han.test(a)) return;
  if (localOnly) {
    const issue=contextual(chars,i);
    if (issue) return issue;
  }
  const pair = a + b, word = chars.slice(i, i+4).join("");
  if (spellings.has(word)) return ["TYPO", 4, spellings.get(word), "固定词语中疑有误字。"];
  for (const repeated of phrases) {
    if (a !== repeated[0]) continue;
    const size = repeated.length;
    if (chars.slice(i, i + 2 * size).join("") === repeated.repeat(2))
      return ["TYPO", 2*size, repeated, "相邻词组重复，建议核对原稿。"];
  }
  if (duplicates.has(pair) && word === pair + pair && han.test(chars[i+4]) &&
      chars.slice(Math.max(0, i-2), i).join("") !== pair && chars.slice(i+4, i+6).join("") !== pair)
    return ["TYPO", 4, pair, "相邻词语疑似重复录入，建议保留一次。"];
  // The manufacturer abbreviation 天汽 must not be changed in isolation.
  if (pair === "天汽" && (/^(?:预报|晴朗|多云|阴沉|转晴|转凉|炎热|寒冷)/u.test(word.slice(2)) ||
      (/^(?:很好|不错|真好)/u.test(word.slice(2)) && /^(?:今天|明天|昨天|今日|明日|近日)$/u.test(chars.slice(Math.max(0, i-2), i).join("")))))
    return ["TYPO", 2, "天气", "此处描述气象状况，疑为“天气”。"];
}

/**
 * Local, advisory only: [] means no supported issue found in inspectable
 * prose, not a grammaticality verdict. Pure literals/code are not inspected.
 * Never rewrite, infer missing positions, or count a skipped span as a hit.
 */
export function localErrorsItems(text, options) {
  const chars = Array.from(text), mask = proseMask(chars);
  requireValue(chars.some((c, i) => mask[i] && han.test(c)), "localErrorsUncertain");
  const occurrences = new Map(), rows = [];
  const edits=spellingCandidates(chars,options);
  for (let i = 0; i < chars.length; i++) {
    if (!mask[i]) continue;
    const found = correction(chars, i, options?.localOnly) ?? edits.get(i);
    if (!found) continue;
    const [label, length, suggestion, explanation] = found, end = i + length;
    if (mask.subarray(i, end).includes(0) || /[\p{M}\u200d]/u.test(chars[end] ?? "")) continue;
    const itemText = chars.slice(i, end).join("");
    if (!occurrences.has(itemText))
      occurrences.set(itemText, new Map(positions(text, itemText).map((start, n) => [start, n])));
    const occurrence = occurrences.get(itemText).get(i);
    requireValue(Number.isInteger(occurrence), "sourceMismatch");
    rows.push({itemText, label, suggestion, explanation, occurrence});
    i = end - 1;
  }
  return convertItems("errors", rows, text);
}
