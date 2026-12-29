export async function request(path, options = {}) {
  const headers =
    options.body instanceof FormData
      ? {}
      : { "Content-Type": "application/json" };
  const response = await fetch(`/api/v1${path}`, {
    ...options,
    headers: { ...headers, ...options.headers },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message || "服务暂不可用，请重试。");
    error.code = payload.error?.code;
    error.status = response.status;
    throw error;
  }
  return payload;
}
export const send = (path, body, method = "POST") =>
  request(path, { method, body: JSON.stringify(body) });

/** Refresh and polling share one list. Only a newer successful read supersedes an older one. */
export function createJobListPublisher(commit) {
  let issued = 0, published = 0;
  return function beginRead() {
    const ticket = ++issued;
    return rows => {
      if (ticket <= published) return;
      if (!Array.isArray(rows)) throw new Error("任务列表不完整，请重新刷新。");
      published = ticket;
      commit(rows);
    };
  };
}

export const taskNames = {
  segmentation: "分词",
  keywords: "关键词",
  pos: "词性",
  ner: "命名实体",
  paragraphs: "原文分段",
  relations: "关系",
  events: "事件",
  sentiment: "情感",
  intent: "意图",
  semantic: "语义",
  errors: "错误",
};
// Localize only display names. Server payloads, filter keys and exported IDs
// use the unchanged Universal Dependencies labels.
export const posNames = {
  ADJ: "形容词", ADP: "介词", ADV: "副词", AUX: "助动词",
  CCONJ: "并列连词", DET: "限定词", INTJ: "感叹词", NOUN: "名词",
  NUM: "数词", PART: "助词", PRON: "代词", PROPN: "专有名词",
  PUNCT: "标点", SCONJ: "从属连词", SYM: "符号", VERB: "动词", X: "其他",
};
export const labelNames = {
  ...posNames,
  POSITIVE: "正面",
  NEGATIVE: "负面",
  NEUTRAL: "中性",
  INFORM: "陈述",
  REQUEST: "请求",
  QUESTION: "提问",
  COMMAND: "指令",
  PROMISE: "承诺",
  OTHER: "其他",
  TOPIC: "主题",
  LIST_ITEM: "列举分点",
  EXPLANATION: "说明",
  CONCLUSION: "总结",
  GRAMMAR: "语法",
  WORD_CHOICE: "用词",
  TYPO: "错别字",
  PUNCTUATION: "标点",
};
export const entityNames = {
  PERSON: "人名",
  LOCATION: "地点",
  ORGANIZATION: "机构",
  TIME: "时间",
  MONEY: "金额",
  ROLE: "身份与职务",
  NATIONALITY: "民族与国籍",
  QUANTITY: "数量",
  RATIO: "比率",
  MEASURE: "度量",
  PRODUCT: "产品",
  TECHNOLOGY: "技术与方法",
  WORK: "作品与文献",
  DOCUMENT: "文件与证件",
  NAMED_EVENT: "专有事件",
  REGULATION: "法规与标准",
  IDENTIFIER: "编号与标识",
  CONTACT: "联系信息",
  NETWORK: "网络资源",
};
export const stateNames = {
  queued: "排队中",
  running: "标注中",
  success: "已完成",
  partialFailure: "部分失败",
  failed: "失败",
  interrupted: "已中断",
  notRequested: "未执行",
};
