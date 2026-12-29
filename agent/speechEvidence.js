// One explicit speech act. Separate the speaker from a reported speaker.
// Never infer delivery from a commitment, or disapproval from a metric.
const indirect = /^(?:客服|对方|他|她|他们|她们|工作人员|经办人|负责人|商家|卖家|买家|客户|公司|承运人|承办人|原告|被告)(?:已|曾|明确|当场)?(?:承诺|答应|要求|请求|保证)(?!金|人|书|函|的)/u;
const commitment = /^(?:我|本人|我们|我方|我司|本公司)(?:保证|承诺|答应|会按时|会准时|会尽快|一定会)(?!书|金|函|人|的|了|过|已|曾)/u;
const action = /(?:寄送|补发|寄给|邮寄|提供|补交|核对|提交|发送|转交|退款|退还|偿还|支付|归还|交付|赔偿|回复|办理|完成|解决|送达|处理|转账)/u;
const affects = /喜欢|讨厌|厌恶|满意|失望|高兴|开心|感谢|担心|不满|遗憾|生气|愤怒|反感|赞同|糟糕|好评|差评|难过|难受|欣慰|期待|希望|不安|激动|害怕|不公|无理|过分|伤心|麻烦事|太差|糟透|真差|恶劣|无耻|不合理|可恶|痛苦|悲伤|糟心|恼火|怀疑|遗失|破损|太慢|太贵|赞美|优秀|出色|极好|太好了|难以接受/u;
const metric = /^(?:系统|平台|日志|工单|后台|设备)(?:已|已经|共|累计)?(?:记录|登记|检测到|报告|统计)(?:了)?[零〇一二两三四五六七八九十百\d]+(?:条|次|起|个)(?:故障|异常|错误|投诉|失败记录)$/u;

export function speechEvidence(sentence) {
  const body = sentence.trim().replace(/。$/u, "");
  if (!body || body.length > 96 || /[，,。：:；;？！?!“”‘’「」《》"]|如果|假设|据说|传言|可能|曾经说|否认|拒绝|并未|没有|尚未|已经完成|但是|不过|是否|希望|吗$|吧$/u.test(body))
    return null;
  if (metric.test(body)) return { intent: "INFORM", sentiment: "NEUTRAL" };
  const verb = action.exec(body)?.[0];
  if (!verb || affects.test(body) || /(?:要求|承诺|保证|答应)(?:书|函|金|人|的|了|过)|务必|严禁|禁止|不得|不要|不能|不再|不会|并非|也许|撤销|取消|事后|的事|的承诺|未兑现|承诺书|保证金|已[经]?提交|并已|随后/u.test(body)) return null;
  let intent;
  if (indirect.test(body)) intent = "INFORM";
  else if (commitment.test(body)) intent = "PROMISE";
  else if (/^(?:请(?!问|求|假|客|示|愿|款)|麻烦(?:您|你)|烦请)/u.test(body)) intent = "REQUEST";
  return intent ? { intent, sentiment: "NEUTRAL", prospective: verb } : null;
}
