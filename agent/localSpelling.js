import { smarkEnv } from "./env.js";
import {localAnalysis} from "./uieHints.js";

export async function enrichSpelling(request,nlp,previous,analyze=localAnalysis) {
  if (request.mode!=="local" || process.env.SMARK_LOCAL_CSC!=="1" ||
      smarkEnv("DUAL_NLP")!=="1" || smarkEnv("UIE_HINTS")!=="1" ||
      !request.tasks?.includes("errors") || previous?.layers?.errors?.status==="success" ||
      typeof request.text!=="string" || !request.text.isWellFormed() ||
      Array.from(request.text).length>256) return nlp;
  const result=await analyze(request.text,"spelling");
  if (!Array.isArray(result?.edits) || result.edits.length>8) return nlp;
  return {...nlp,spelling:result.edits};
}

const han=/^[\u4e00-\u9fff]$/u;
const identity=/[他她它您你我谁某甲乙丙丁〇一二三四五六七八九十千万亿零壹贰叁肆伍陆柒捌玖拾]/u;

export function spellingCandidates(chars,nlp) {
  const edits=new Map(), seen=new Set();
  if (!nlp?.localOnly || !Array.isArray(nlp.spelling) || nlp.spelling.length>8 || chars.length>256) return edits;
  const protectedRows=[nlp.rows,nlp.uie?.rows].flatMap(rows=>Array.isArray(rows)?rows:[]);
  for(const row of nlp.spelling) {
    if(!Array.isArray(row)||row.length!==3)continue;
    const [i,value,p]=row;
    if(!Number.isSafeInteger(i)||i<0||i>=chars.length || typeof value!=="string" ||
        !han.test(chars[i]) || !han.test(value) || value===chars[i] || identity.test(value+chars[i]) ||
        !Number.isFinite(p) || p<.95 || p>1)continue;
    if(seen.has(i)){edits.delete(i);continue;}
    seen.add(i);
    if(protectedRows.some(r=>Array.isArray(r)&&r[0]<=i&&i<r[1]))continue;
    const left=chars.slice(Math.max(0,i-5),i).join(""),right=chars.slice(i+1,i+6).join("");
    if(/(?:姓名|叫作|名为|学号|电话|地址|地名|编号|路名|原告|被告|姓|叫|名)[：:\s]?[\p{Script=Han}]{0,2}$/u.test(left) ||
       /^[\p{Script=Han}]{0,3}(?:公司|大学|集团|先生|女士|市|区|县|镇|路|街|村|银行|学院|政府|法院)/u.test(right) ||
       /[\dA-Za-z〇某]$/u.test(left) || /^[\dA-Za-z〇某]/u.test(right))continue;
    edits.set(i,["TYPO",1,value,"本地纠错模型提示可能存在错字，请核对原文。"]);
  }
  return edits;
}
