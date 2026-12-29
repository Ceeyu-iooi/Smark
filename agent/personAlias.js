export function maskedPeople(text) {
  // Infer an alias only when introduced in a person role. Match whole
  // numbers, so e.g. person 2 is never duplicated inside person 21.
  const introductions=/(?:原告|被告|上诉人|申请执行人|被执行人|申请人|第三人|诉讼代理人|委托代理人|法定代理人|证人)[：: ]*([\p{Script=Han}]某{1,2}(?:[0-9]{1,4}|[甲乙丙丁])?)(?=[，,、。；;：（(\s]|$)/gu;
  const known=new Set(Array.from(text.matchAll(introductions),m=>m[1]));
  const rows=[];
  if (!known.size) return rows;
  let previous=0, start=0;
  for (const match of text.matchAll(/[\p{Script=Han}]某{1,2}(?:[0-9]{1,4}|[甲乙丙丁])?(?![0-9某甲乙丙丁]|公司|集团|银行)/gu)) {
    let word=match[0];
    if(!known.has(word)){
      // A known numbered person may touch a grouped amount with no separator.
      if(!/[,，]/u.test(text[match.index+word.length]??"")) continue;
      if(!/\d{4}$/u.test(word)||!known.has(word.slice(0,-3))||
        !/^(?:[,，]\d{3})+(?:[.．]\d+)?元/u.test(text.slice(match.index+word.length))) continue;
      word=word.slice(0,-3);
    }
    start+=Array.from(text.slice(previous,match.index)).length;
    previous=match.index;
    rows.push({start,end:start+Array.from(word).length,word,label:"PERSON"});
  }
  return rows;
}
