// Only aggregate measurements cross the presentation boundary.
export const modeLabels = { local: "本地 NLP", hybrid: "NLP + DeepSeek", model: "DeepSeek" };
export const layerLabels = {
  segmentation: "分词", keywords: "关键词", pos: "词性", ner: "命名实体", paragraphs: "分段",
  relations: "关系", events: "事件", sentiment: "情感", intent: "意图", semantic: "语义结构", errors: "纠错",
};
export const metricLabels = { f1: "F1", precision: "精确率", recall: "召回率" };
export const matrixMetrics = {...metricLabels, completion:"完成率"};
export const modeIds = Object.keys(modeLabels);
export const validCount = (x) => Number.isSafeInteger(x) && x >= 0;
export const validRate = (x) => Number.isFinite(x) && x >= 0 && x <= 1;
export const rateText = (x) => validRate(x) ? (100 * x).toFixed(1) + "%" : "—";
export const countText = (x) => validCount(x) ? x.toLocaleString("zh-CN") : "—";
export const latencyText = (x) => Number.isFinite(x) && x >= 0 ? x.toLocaleString("zh-CN", {maximumFractionDigits:1}) + " ms" : "—";
export function hasReport(data) {
  return !!data && typeof data === "object" && typeof data.corpusName === "string"
    && (typeof data.datasetFingerprint === "string" || (data.evidenceKind==="unlabelled-local" && data.datasetFingerprint===null)) && typeof data.split === "string"
    && modeIds.every(id => ["measured","not-run"].includes(data.modes?.[id]?.measurement));
}
export function cellValue(mode, key, metric) {
  if (mode?.measurement !== "measured") return null;
  const layer = mode.layers?.[key];
  if (metric==="completion") {
    return validCount(layer?.requested) && layer.requested>0 && validCount(layer.succeeded) && layer.succeeded<=layer.requested ? layer.succeeded / layer.requested : null;
  }
  if (!layer || !validCount(layer.goldDocuments) || layer.goldDocuments === 0) return null;
  const value = layer.micro?.[metric];
  return validRate(value) ? value : null;
}
export function cellReason(mode, key, metric) {
  if (mode?.measurement !== "measured") return "未实测";
  const layer = mode.layers?.[key];
  if (!layer || !validCount(layer.requested) || layer.requested === 0) return "未请求";
  if (metric==="completion") return validRate(cellValue(mode,key,metric)) ? rateText(cellValue(mode,key,metric)) : "不可计算";
  if (!validCount(layer.goldDocuments) || !layer.goldDocuments) return "无金标";
  return cellValue(mode,key,metric) === null ? "不可计算" : rateText(cellValue(mode,key,metric));
}
export function isTraining(data) {
  if (data?.schema !== "smark.keyphrase-recurrence.v1" || data.humanGold !== false ||
      !Array.isArray(data.epochs) || !data.epochs.length || data.epochs.length > 10000) return false;
  const isPoint = p => p && ["precisionAt5","mrrAt10"].every(k => p[k] === null || validRate(p[k]));
  return data.epochs.every(e => validCount(e?.epoch) && isPoint(e.dev)) &&
    data.epochs.every((e,i,arr) => !i || arr[i-1].epoch < e.epoch) &&
    data.epochs.some(e => e.epoch === data.selectedEpoch) &&
    isPoint(data.test?.baseline) && isPoint(data.test?.trained);
}
// Construct a new object at every level: do not copy unknown fields, per-document
// keys, example phrases or weights from internal reports to the public artifact.
export function trainingFigureSummary(data) {
  if (!isTraining(data) || data.objective !== "phrase_recurrence") throw Error("Invalid training report");
  const scores = p => ({
    documents: validCount(p?.documents) ? p.documents : null,
    eligibleDocuments: validCount(p?.eligibleDocuments) ? p.eligibleDocuments : null,
    precisionAt5:p.precisionAt5,mrrAt10:p.mrrAt10,
  });
  const split = s => Object.fromEntries(["train","dev","test"].map(k=>[k,validCount(s?.[k])?s[k]:null]));
  const pair = arr => Array.isArray(arr) && arr.length===2 && arr.every(v=>Number.isFinite(v)&&v>=-1&&v<=1) && arr[0]<=arr[1] ? [arr[0],arr[1]]:null;
  return {schema:data.schema,objective:data.objective,humanGold:false,splits:split(data.splits),
    preQuarantineSplits:split(data.preQuarantineSplits),quarantinedDocuments:validCount(data.quarantinedDocuments)?data.quarantinedDocuments:null,
    devBaseline:data.devBaseline && ["precisionAt5","mrrAt10"].every(k=>validRate(data.devBaseline[k])) ? scores(data.devBaseline):null,
    selectedEpoch:data.selectedEpoch,epochs:data.epochs.map(e=>({epoch:e.epoch,dev:scores(e.dev)})),
    test:{baseline:scores(data.test.baseline),trained:scores(data.test.trained)},
    paired95:{precisionAt5:pair(data.paired95?.precisionAt5),mrrAt10:pair(data.paired95?.mrrAt10)}};
}
export function changeText(a,b,ratio=false) {
  if (!validRate(a)||!validRate(b)) return "—";
  return signedChange(b-a,ratio);
}
export function signedChange(v, ratio=false) {
  if (!Number.isFinite(v)||v < -1 || v > 1) return "—";
  return (v>0?"+":"")+(ratio?v:100*v).toFixed(ratio?3:1)+(ratio?"":" 个百分点");
}
export function trendSegments(epochs,key, width=620, height=148) {
  if (!epochs?.length) return [];
  const min=epochs[0].epoch, max=epochs.at(-1).epoch;
  const segments=[]; let segment=[];
  for (const {epoch,dev} of epochs) {
    if (!validRate(dev?.[key])) {
      if (segment.length) segments.push(segment);
      segment=[]; continue;
    }
    const x=max===min?width/2:(epoch-min)/(max-min)*width, y=(1-dev[key])*height;
    segment.push({x,y,epoch,value:dev[key]});
  }
  if (segment.length) segments.push(segment);
  return segments;
}
