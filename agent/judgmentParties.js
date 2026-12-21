import {nameSignals} from "./nameSignals.js";
import {partyWeights} from "./partyWeights.js";
// 只从明确介绍的当事人建立身份边。不把“原告”“其代理人”等代称和
// 某个人强制合并；相同化名在不同位置仍是各自独立的证据。
const roles = "再审申请人|被申请人|申请人|被上诉人|上诉人|原审原告|原审被告人|原审被告|犯罪嫌疑人|嫌疑人|原告人|被告人|原告|被告|第三人|自诉人|被害人|受害人|公诉机关";
const representatives = "委托诉讼代理人|委托代理人|诉讼代理人|法定代理人|法定代表人|辩护人";
const heading = new RegExp(
  String.raw`(?:^|[\s，,：:；;。！？!?]|\p{Extended_Pictographic})(?<role>${roles}|${representatives})(?:[（(](?<prior>原审原告|原审被告人|原审被告)[）)])?[ \t　：:]*`,
  "dgu",
);
const institution = /^[\p{Script=Han}A-Za-z0-9（）()·]{1,38}(?:有限责任公司|有限公司|股份公司|分公司|公司|律师事务所|人民法院|人民检察院|合作社|银行|分行|支行|医院|大学|中心|工厂|集团)(?=$|[，,、。；;：:（(\s]|诉称|辩称|提出|上诉|指控|系|向)/u;
// A masked name cannot fall through to a longer unmasked name containing
// the start of a predicate, e.g. “李某未作” before “答辩”.
const person = /^(?:\p{Script=Han}(?:某{1,2}|[×X＊*]{1,2})(?:[甲乙丙丁戊己庚辛壬癸]|[0-9０-９]{1,4})?|某[甲乙丙丁戊己庚辛壬癸]|\p{Script=Han}{2,4}?)(?=$|[，,、。；;：:（(\s]|诉称|起诉|辩称|答辩|辩解|上诉|提出|请求|主张|认为|申请撤诉|未到庭|(?:均)?(?:未|没有|不)(?:作出?|提交|提供)?(?:书面)?答辩|指控|表示|承认|系|称)/u;
const notPerson = /^(?:当庭|当场|口头|书面|撤诉|败诉|胜诉|拒绝|无异议|出庭|缺席|承认|予以|撤回|变更|从未|未|没有|已|另|其|因|系|方面|委托|诉讼|代理|律师|辩护|申请|提出|请求|起诉|主张|诉称|认为|答辩|抗辩|辩称|的|双方|本人|不|同意|应当|支付|给付|承担|到庭|姓名|身份|证人|法定|反诉|上诉|原告|被告|嫌疑人|被害人|第三人|法院|公诉|提供|提交|举证|否认|表示|自认|经传唤|经本院|住所|住址|不详|匿名|为|在|向本院|向法院|与)/u;
// 无冒号时，“被告承认借款”之类很容易被短词正则吃成姓名。
// 对未脱敏的连续汉字再要求常见姓氏起点，少收比补造人名更安全。
const surname = /^(?:欧阳|诸葛|上官|司马|慕容|夏侯|[赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳酆鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄穆萧尹姚邵湛汪祁毛禹狄米贝明臧计伏成戴宋茅庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄江童颜郭梅盛林刁钟徐邱骆高夏蔡田樊胡凌霍虞万支柯管卢莫房裘解应宗丁宣邓郁单杭洪包左石崔吉龚程嵇邢滑裴陆荣翁荀羊甄曲封靳段富巫乌焦巴弓牧隗山谷车侯全向仇宁白游乔谭温文曾赖易黎叶付龙申刘尚闫冉翟阎晓鄢庄廖邝冷展肖])/u;
const notInstitution = /^(?:委托|提交|请求|主张|辩称|提供|起诉|向|系|与|的|为|诉称|代理|经|认为|诉讼|未|称|辩护)/u;
const legalRole = new RegExp(`^(?:${roles})$`, "u");
const roleOnly = new RegExp(`^(?:${roles}|${representatives}|本院|法院|当事人|公诉人|审判员|法官|书记员|律师|证人)$`, "u");

function readName(tail, introduced) {
  const company = institution.exec(tail)?.[0];
  if (company && !notInstitution.test(company)) return { word: company, label: "ORGANIZATION" };
  const name = person.exec(tail)?.[0];
  if (!name || notPerson.test(name) || roleOnly.test(name) ||
      !introduced && !surname.test(name) && !/[某×X＊*]/u.test(name) ||
      /^[0-9０-９]/u.test(tail.slice(name.length))) return;
  return { word: name, label: "PERSON" };
}

// Internal offsets are UTF-16 for direct use with RegExp indices. Convert at
// exactly one boundary when projecting back to the shared annotation contract.
export function collectParties(text) {
  const names = new Map(), introductions = [], roster = new Map();
  for (const match of text.matchAll(heading)) {
    const { role, prior } = match.groups;
    const start = match.indices.groups.role[0];
    let cursor = match.indices[0][1];
    // Only bridge a single line break in an explicit masked party field.
    const continuation = /^[\r]?\n[ \t　]*([\p{Script=Han}]某{1,2}(?:[甲乙丙丁]|[0-9]{1,3})?)(?=[，,。；;（(]|$)/u.exec(text.slice(cursor));
    if (continuation && legalRole.test(role) && /[：:]/u.test(match[0])) {
      const word = continuation[1];
      const suffix = text.slice(cursor + continuation[0].length);
      const score = nameSignals(word, suffix).reduce((sum, x, i) => sum + x * partyWeights[i], 0);
      if (score >= 0) cursor += continuation[0].length - word.length;
    }
    const listed = [];
    while (cursor < text.length) {
      const found = readName(text.slice(cursor, cursor + 96), /[：:]/u.test(match[0]));
      if (!found || (role === "公诉机关" && !found.word.endsWith("检察院"))) break;
      // Missing separator before a demographic field: require a second
      // explicit role + name followed by a predicate. A name ending in
      // 男 or 女 alone never proves that the final character is metadata.
      if (found.label === "PERSON" && /^.{2,3}[男女]$/u.test(found.word) &&
          /^[，,]/u.test(text[cursor + found.word.length])) {
        const short = found.word.slice(0,-1);
        if (["向","出具","于"].some(v => text.includes(role + short + v)) &&
            !text.includes(role + found.word, cursor + found.word.length)) found.word = short;
      }
      const mention = { ...found, index: cursor };
      names.set(cursor, mention);
      listed.push(mention);
      if (legalRole.test(role)) roster.set(found.word, found.label);
      cursor += found.word.length;
      const next = /^\s*、[ \t　]*/u.exec(text.slice(cursor, cursor + 12));
      if (!next) break;
      cursor += next[0].length;
    }
    if (!legalRole.test(role) || !listed.length) continue;
    for (const actor of listed) {
      const end = actor.index + actor.word.length;
      const evidence = { word: text.slice(start, end), index: start };
      introductions.push({ actor, role: { word: role, index: start }, evidence });
      if (prior) introductions.push({
        actor, role: { word: prior, index: match.indices.groups.prior[0] }, evidence,
      });
    }
  }

  // A standalone court title or counsel's firm can be an organization,
  // but its proximity to a party does not confer that party's status.
  const offices = /(?:^|[。；;，,\r\n])[　 \t]*(?<name>(?:最高|[\p{Script=Han}]{1,16}(?:省|市|县|区|州|旗)(?:高级|中级)?)人民法院|[\p{Script=Han}]{2,16}律师事务所)(?=律师|[。；;，,\s]|$)/dgu;
  for (const match of text.matchAll(offices)) {
    const word = match.groups.name, index = match.indices.groups.name[0];
    if (!notInstitution.test(word) && !/原告|被告|公诉|参观|走访|送达|代理人|上诉人/u.test(word))
      names.set(index, { word, index, label: "ORGANIZATION" });
  }

  // Reuse a literal name in the same document, never a partial anonymous
  // number, a guessed real name or a surname standing alone.
  const people = [];
  if (roster.size) {
    const alternatives = [...roster.keys()].sort((a, b) => b.length - a.length)
      .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    for (const match of text.matchAll(new RegExp(alternatives.join("|"), "gu"))) {
      const [word] = match, index = match.index;
      const tail = text.slice(index + word.length, index + word.length + 20);
      if (/^(?:某|[×X＊*]|有限公司|公司|集团|银行|大学)/u.test(tail) ||
          /^[0-9０-９]/u.test(tail) && !/^(?:[0-9０-９]{1,3}(?:[,，][0-9０-９]{3})+|[0-9０-９]+)(?:[.．][0-9０-９]+)?[万亿]?元/u.test(tail) ||
          /某$/u.test(word) && /^[甲乙丙丁戊己庚辛壬癸]/u.test(tail)) continue;
      const mention = { word, index, label: roster.get(word) };
      names.set(index, mention);
      people.push(mention);
    }
  }
  return { names: [...names.values()], introductions, people };
}

export function validPartyEntity(item, verified, supplement) {
  if (item.label === "PERSON" && roleOnly.test(item.itemText)) return false;
  const span = item.spans[0];
  const name = verified.find(value => value.spans[0].start < span.end && span.start < value.spans[0].end);
  if (!name) return true;
  return !supplement && item.label === name.label && item.itemText === name.itemText &&
    span.start === name.spans[0].start;
}
