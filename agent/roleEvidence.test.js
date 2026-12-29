import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve("profile/verification/role-evidence");
await mkdir(root, { recursive: true });
const dir = await mkdtemp(resolve(root, "run-"));
process.env.SEMANOTE_RUNTIME_ROOT = dir;
after(() => rm(dir, { recursive: true }));
const { annotate } = await import("./agent.js");
const { cacheIdentity } = await import("./provider.js");
const { validateResponse } = await import("./contract.js");

async function check(text, payload, { rows, cache } = {}) {
  const request = { text, tasks: Object.keys(payload), requestId: randomUUID(), revisionId: randomUUID() };
  const config = { id: "fixture", apiKey: randomUUID(), model: "test", baseUrl: "https://example.org/v1", timeoutSeconds: 10 };
  if (cache) {
    const path = resolve(dir, "annotation-cache");
    await mkdir(path, { recursive: true });
    await writeFile(resolve(path, cacheIdentity(config, text) + ".json"), JSON.stringify(cache));
  }
  const result = await annotate(request, config, {
    useCache: Boolean(cache), localNlp: rows && { engine: "hanlp-portable-1.8.6", rows },
    providerCall: async () => ({ payload, log: {} }),
  });
  validateResponse(request, result);
  return result;
}

const text = "🎨乔楚拜访白露。";
const paired = "🎨乔楚拜访白露，白露送别乔楚。";
const names = [[1, 3, "PERSON"], [5, 7, "PERSON"]];
const ref = (itemText, n) => ({ itemText, occurrences: [n] });

test("编号、词面、显式位置指向相同角色时只保留一条，事件键顺序不影响身份", async () => {
  const result = await check(text, {
    relations: [[0, "拜访", 0, 1], [0, "拜访", "乔楚", "白露"]],
    events: [[0, "拜访", { subject: [0], object: [1] }],
      [0, "拜访", { object: ["白露"], subject: ["乔楚"] }],
      [0, "拜访", { subject: [ref("乔楚", 0)], object: ["白露"] }]],
  }, { rows: names });
  const { relations, events } = result.layers;
  assert.equal(relations.result.items.length, 1);
  assert.equal(events.result.items.length, 1);
  assert.equal(relations.result.items[0].subject.spans[0].start, 1);
  assert.equal(events.result.items[0].roles.object[0].spans[0].start, 5);
});

test("同句内多处裸词面不得全部绑给同一角色，已定位的其他层不受影响", async () => {
  const result = await check("🎨乔楚拜访白露，乔楚拜访白露。", {
    relations: [[0, "拜访", "乔楚", "白露"]],
    events: [[0, "拜访", { subject: ["乔楚"], object: ["白露"] }]],
    keywords: ["乔楚"],
  });
  for (const task of ["relations", "events"]) {
    assert.equal(result.layers[task].error?.code, "ambiguousRole");
    assert.equal(result.layers[task].result, null);
  }
  assert.equal(result.layers.keywords.status, "success");
});

test("同句同词面但指向不同出现的角色仍然分开，显式多处位置原样保留", async () => {
  const result = await check(paired, {
    relations: [[0, "交往", 0, 1], [0, "交往", 3, 2]],
    events: [[0, "交往", { subject: [0], object: [1] }],
      [0, "交往", { subject: [3], object: [2] }],
      [0, "交往", { subject: [{ itemText: "乔楚", occurrences: [0, 1] }] }]],
  }, { rows: [...names, [8, 10, "PERSON"], [12, 14, "PERSON"]] });
  assert.deepEqual(result.layers.relations.result.items.map(x => [x.subject.spans[0].start, x.object.spans[0].start]),
    [[1, 5], [12, 8]]);
  assert.deepEqual(result.layers.events.result.items.map(x => x.roles.subject[0].spans.map(s => s.start)),
    [[1], [12], [1, 12]]);
});

test("旧缓存等价角色直接合并，不额外调用模型", async () => {
  const base = { itemText: text, occurrence: 0, label: "拜访" };
  const result = await check(text, { relations: [], events: [] }, { cache: {
    relations: [{ ...base, subject: "乔楚", object: "白露" },
      { ...base, subject: ref("乔楚", 0), object: ref("白露", 0) }],
    events: [{ ...base, roles: { subject: ["乔楚"] } }, { ...base, roles: { subject: [ref("乔楚", 0)] } }],
  } });
  assert.equal(result.execution.networkCalls, 0);
  for (const task of ["relations", "events"]) assert.equal(result.layers[task].result.items.length, 1);
});

test("旧缓存模糊角色仅所属层未命中，其他层可继续复用", async () => {
  const result = await check(paired, {
    events: [[0, "送别", { subject: [ref("白露", 1)] }]], keywords: [],
  }, { cache: {
    events: [{ itemText: paired, occurrence: 0, label: "送别", roles: { subject: ["白露"] } }],
    keywords: [{ itemText: "白露" }],
  } });
  assert.equal(result.execution.networkCalls, 1);
  assert.equal(result.execution.reusedLayers, 1);
  assert.equal(result.layers.keywords.result.items[0].itemText, "白露");
  assert.deepEqual(result.layers.events.result.items[0].roles.subject[0].spans.map(s => s.start), [8]);
});

test("证据句外唯一裸角色不能隐式绑定，明确位置仍支持跨句指代", async () => {
  const source = "📘林安在苏州登记。顾清送来合同。";
  const incorrect = await check(source, {
    relations: [[1, "登记", "林安", "合同"]],
    events: [[1, "送来", {subject:["林安"], object:["合同"]}]],
    keywords: ["合同"],
  });
  assert.equal(incorrect.layers.relations.error?.code, "ambiguousRole");
  assert.equal(incorrect.layers.events.error?.code, "ambiguousRole");
  assert.equal(incorrect.layers.keywords.status, "success");
  // Cross-sentence links supported by an explicit reference are still allowed.
  const narrated = "📘林安留了一份合同。她后来请求登记。";
  const explicit = await check(narrated, {
    relations: [[1, "请求", ref("林安",0), "登记"]],
    events: [[1, "请求", {subject:[ref("林安",0)], object:["登记"]}]],
  });
  for (const task of ["relations","events"]) assert.equal(explicit.layers[task].status,"success");
  assert.equal(explicit.layers.relations.result.items[0].subject.spans[0].start,1);
});

test("显式未发生的事件不能只凭同词面的证据被记为成功", async () => {
  const text = "双方还没有签约。会议已结束。";
  const output = await check(text, {
    events: [[0, "签约", {subject:["双方"]}]],
    keywords: ["签约"],
  });
  assert.equal(output.layers.events.error?.code,"negatedEvent");
  assert.equal(output.layers.keywords.status,"success");
  const ready = await check("双方于周三签约。", {
    events: [[0, "签约", {subject:["双方"],time:["周三"]}]],
  });
  assert.equal(ready.layers.events.status,"success");
  const double = await check("双方并不是没有签约。", {
    events: [[0, "签约", {subject:["双方"]}]],
  });
  assert.equal(double.layers.events.status,"success");
  const multi = await check("双方此前没有签约，周三终于签约。", {
    events: [[0, "签约", {subject:["双方"],time:["周三"]}]],
  });
  assert.equal(multi.layers.events.status,"success");
});

test("不复用旧缓存中的证据句外裸角色或明确否定事件", async () => {
  const source="周宁还没有签约。顾清发来资料。";
  const output=await check(source,{relations:[],events:[],keywords:[]},{cache:{
    relations:[{itemText:"顾清发来资料。",label:"发送",subject:"周宁",object:"资料"}],
    events:[{itemText:"周宁还没有签约。",label:"签约",roles:{subject:["周宁"]}}],
    keywords:[{itemText:"资料"}],
  }});
  assert.equal(output.execution.networkCalls,1);
  assert.equal(output.execution.reusedLayers,1);
  assert.equal(output.layers.relations.result.items.length,0);
  assert.equal(output.layers.events.result.items.length,0);
});

test("带可靠显式位置的同句分类逆序回包要按原文位置归位，不能按返回顺序错贴", async () => {
  const result=await check("请确认。请确认。",{intent:[
    ["请确认。","QUESTION","1"],["请确认。","REQUEST",0],
  ]});
  assert.deepEqual(result.layers.intent.result.items.map(x=>[x.spans[0].start,x.label]),
    [[0,"REQUEST"],[4,"QUESTION"]]);
});

test("不靠顺序掩盖同一原文位置的冲突分类", async () => {
  const result=await check("请确认。请确认。",{intent:[
    ["请确认。","REQUEST",0],["请确认。","QUESTION",0],
  ], keywords:["确认"]});
  assert.equal(result.layers.intent.status,"failed");
  assert.equal(result.layers.keywords.status,"success");
});

test("同一证据完整的一基编号可复位，缺号或混合冲突不猜", async () => {
  const source="请确认。请确认。";
  const good=await check(source,{intent:[["请确认。","QUESTION",2],["请确认。","REQUEST",1]]});
  assert.deepEqual(good.layers.intent.result.items.map(x=>x.label),["REQUEST","QUESTION"]);
  const bad=await check(source,{intent:[["请确认。","QUESTION",1],["请确认。","REQUEST",3]]});
  assert.equal(bad.layers.intent.status,"failed");
});

test("一个句子里两个相反方向的直接动词分句可按原文找回四个角色位置", async () => {
  const text="🧭何岚邀请宋桥，宋桥邀请何岚。";
  const result=await check(text,{
    relations:[[0,"邀请","何岚","宋桥"],[0,"邀请","宋桥","何岚"]],
    events:[[0,"邀请",{subject:["何岚"],object:["宋桥"]}],
      [0,"邀请",{subject:["宋桥"],object:["何岚"]}]],
  });
  assert.deepEqual(result.layers.relations.result.items.map(x=>[x.subject.spans[0].start,x.object.spans[0].start]),
    [[1,5],[8,12]]);
  assert.deepEqual(result.layers.events.result.items.map(x=>[x.roles.subject[0].spans[0].start,x.roles.object[0].spans[0].start]),
    [[1,5],[8,12]]);
});

test("同篇否定和已经发生的陈述并存，只剔除明显矛盾，不丢整层", async () => {
  const text="杜仪没有聘请叶茗。叶茗聘请了杜仪。";
  const result=await check(text,{
    relations:[[0,"聘请","杜仪","叶茗"],[1,"聘请","叶茗","杜仪"]],
    events:[[0,"聘请",{subject:["杜仪"],object:["叶茗"]}],
      [1,"聘请",{subject:["叶茗"],object:["杜仪"]}]],
  });
  assert.equal(result.status,"success");
  assert.equal(result.execution.discardedNegatedAssertions,2);
  assert.deepEqual(result.layers.relations.result.items.map(x=>x.subject.itemText),["叶茗"]);
  assert.deepEqual(result.layers.events.result.items.map(x=>x.roles.subject[0].itemText),["叶茗"]);
});

test("当所有关系都与明确的否定证据矛盾时，不把整层标为成功", async () => {
  const result=await check("杜仪没有聘请叶茗。",{
    relations:[[0,"聘请","杜仪","叶茗"]],keywords:["聘请"],
  });
  assert.equal(result.layers.relations.error?.code,"negatedRelation");
  assert.equal(result.layers.keywords.status,"success");
});

test("条件句的假设动作不能当事实，后件含真实动作时不误删", async () => {
  const condition="如果章蕊收购锦原科技有限公司，合同才会生效。";
  const result=await check(condition,{
    relations:[[0,"收购","章蕊","锦原科技有限公司"]],
    events:[[0,"收购",{subject:["章蕊"],object:["锦原科技有限公司"]}]],
    keywords:["合同"],
  });
  assert.equal(result.layers.events.error?.code,"conditionalEvent");
  assert.equal(result.layers.relations.error?.code,"conditionalRelation");
  assert.equal(result.layers.keywords.status,"success");
  const positive=await check("如果您问我，章蕊已经收购锦原科技有限公司。",{
    relations:[[0,"收购","章蕊","锦原科技有限公司"]],
    events:[[0,"收购",{subject:["章蕊"],object:["锦原科技有限公司"]}]],
  });
  assert.equal(positive.status,"success");
});

test("分号两侧互相借阅时用原文方向与时间拆开重复角色，保留书名和位置",async()=>{
  const source="📘4月3日上午，林夏在苏州图书馆向乔宁借了《山海地图》；同日下午，乔宁在苏州图书馆向林夏借了《江南笔记》。";
  const r=await check(source,{
    relations:[[0,"借","林夏","乔宁"],[0,"借","乔宁","林夏"]],
    events:[[0,"借阅",{subject:["林夏"],object:["《山海地图》"],time:["4月3日上午"],location:["苏州图书馆"]}],
      [0,"借阅",{subject:["乔宁"],object:["《江南笔记》"],time:["同日下午"],location:["苏州图书馆"]}]],
  });
  assert.equal(r.status,"success");
  const cp=(s,from=0)=>Array.from(source.slice(0,source.indexOf(s,from))).length;
  const split=source.indexOf("；");
  assert.deepEqual(r.layers.relations.result.items.map(x=>[x.subject.spans[0].start,x.object.spans[0].start]),[
    [cp("林夏"),cp("乔宁")],[cp("乔宁",split),cp("林夏",split)],
  ]);
  assert.deepEqual(r.layers.events.result.items.map(x=>x.roles.location[0].spans[0].start),[cp("苏州图书馆"),cp("苏州图书馆",split)]);
  assert.deepEqual(r.layers.events.result.items.map(x=>x.roles.object[0].itemText),["《山海地图》","《江南笔记》"]);
});

test("向对方借按原文纠正方向；事件不能混用另一分句的时间",async()=>{
  const source="周一，林夏向乔宁借了《山海地图》；周二，乔宁向林夏借了《江南笔记》。";
  const r=await check(source,{
    relations:[[0,"借给","林夏","乔宁"]],
    events:[[0,"借阅",{subject:["林夏"],object:["《山海地图》"],time:["周二"]}]],
  });
  assert.equal(r.layers.relations.result.items[0].label,"借");
  assert.equal(r.layers.events.status,"failed");
});

test("同向同人重复借阅，缺少书名或时间不能猜位置；引用号外不划错分句",async()=>{
  const source="周一，林夏向乔宁借了《甲；乙》；周二，林夏向乔宁借了《丙》。";
  const r=await check(source,{
    relations:[[0,"借","林夏","乔宁"]],
    events:[[0,"借阅",{subject:["林夏"],object:["《甲；乙》"],time:["周一"]}]],
  });
  assert.equal(r.layers.relations.status,"failed");
  assert.equal(r.layers.events.status,"success");
  assert.equal(r.layers.events.result.items[0].roles.object[0].itemText,"《甲；乙》");
});

test("不同名称与半角分号也能按借入者原位绑定，单笔合法借出不误拒",async()=>{
  const source="星期三上午，许依从程飞借阅了《城市园艺》;次日晚上，程飞从许依借了《河口访谈》。陶清把《语法手册》借给季英。";
  const r=await check(source,{relations:[
    [0,"借入","程飞","许依"],[0,"借阅","许依","程飞"],[1,"借给","陶清","季英"],
  ]});
  assert.equal(r.layers.relations.status,"success");
  const src=Array.from(source);
  assert.deepEqual(r.layers.relations.result.items.toSorted((a,b)=>a.subject.spans[0].start-b.subject.spans[0].start).map(row=>{
    const s=row.subject.spans[0].start, o=row.object.spans[0].start;
    return [src.slice(s,o+2).join(""),row.label];
  }),[["许依从程飞","借阅"],["程飞从许依","借入"],["陶清把《语法手册》借给季英","借给"]]);
});

test("条件的后件只是可能结果，保留同篇已发生事件",async()=>{
  const text="如果博物馆收到申请，馆方才会签发证件。馆方周二已经寄送表格。";
  const output=await check(text,{
    events:[[0,"收到申请",{subject:["博物馆"],object:["申请"]}],
      [0,"签发证件",{subject:["馆方"],object:["证件"]}],
      [1,"寄送",{subject:["馆方"],object:["表格"],time:["周二"]}]],
    relations:[[0,"签发证件","馆方","证件"],[1,"寄送","馆方","表格"]],
  });
  assert.equal(output.status,"success");
  assert.equal(output.execution.discardedConditionalAssertions,3);
  for(const k of ["events","relations"]) assert.deepEqual(output.layers[k].result.items.map(x=>x.label),["寄送"]);
});

test("引语中假设后果不会被当成已发生，多个同词面不猜是哪个",async()=>{
  const quoted=await check("“假如沈云提交申请，中心就会发送通知。”",{
    events:[[0,"发送通知",{subject:["中心"],object:["通知"]}]], keywords:["申请"],
  });
  assert.equal(quoted.layers.events.error?.code,"conditionalEvent");
  const mixed=await check("如果沈云送件，中心便会发送通知，中心周一已经发送通知。",{
    events:[[0,"发送通知",{subject:["中心"],object:[ref("通知",1)],time:["周一"]}]],
  });
  assert.equal(mixed.layers.events.status,"failed"); // bare 中心 remains ambiguous; do not force either occurrence.
  const anchored=await check("如果沈云送件，中心便会发送通知，中心周一已经发送通知。",{
    events:[[0,"发送通知",{subject:[ref("中心",1)],object:[ref("通知",1)],time:["周一"]}]],
  });
  assert.equal(anchored.layers.events.status,"success");
  assert.equal(anchored.execution.discardedConditionalAssertions,0);
});

test("同句分号后的事实和普通疑问开头后的实况保留",async()=>{
  const text="如果仓库收到申请，管理员就会签发凭证；管理员昨天已经处理旧单。";
  const r=await check(text,{events:[[0,"签发凭证",{subject:[ref("管理员",0)],object:["凭证"]}],
    [0,"处理",{subject:[ref("管理员",1)],object:["旧单"],time:["昨天"]}]]});
  assert.equal(r.status,"success");
  assert.deepEqual(r.layers.events.result.items.map(x=>x.label),["处理"]);
  const actual=await check("如果您问我，馆方周二已经签发证件。",{
    events:[[0,"签发证件",{subject:["馆方"],object:["证件"]}]],
  });
  assert.equal(actual.status,"success");
});

test("只有条件后件的一条错误时不能变成全层成功",async()=>{
  const text="只要仓库收到申请，管理员就会签发凭证。";
  const r=await check(text,{events:[[0,"签发凭证",{subject:["管理员"],object:["凭证"]}]]});
  assert.equal(r.layers.events.error?.code,"conditionalEvent");
});

test("付款单只列出金额不是实际付款，合法付款和文档事件照留",async()=>{
  const source="付款单只列出67.81美元。财务周三已付款。";
  const r=await check(source,{
    relations:[[0,"付款","付款单","67.81美元"]],
    events:[[0,"付款",{object:["67.81美元"]}],[0,"列出",{subject:["付款单"],object:["67.81美元"]}],
      [1,"付款",{subject:["财务"],time:["周三"]}]],
  });
  assert.equal(r.layers.relations.error?.code,"documentOnlyRelation");
  assert.deepEqual(r.layers.events.result.items.map(x=>x.label),["列出","付款"]);
});
test("付款申请单列出预算和汇款计划分别不证实资金移动",async()=>{
  const source="付款申请单显示需付210澳元。电子汇款计划上写明320港元。";
  const r=await check(source,{
    events:[[0,"付款",{object:["210澳元"]}],[1,"汇款",{object:["320港元"]}]],keywords:["汇款计划"],
  });
  assert.equal(r.layers.events.error?.code,"documentOnlyEvent");
  assert.equal(r.layers.keywords.status,"success");
});
test("票据明确确认实收、退款成功或到账时，不按文档误删",async()=>{
  const source="付款单注明已到账55美元。退款单记录退款成功。";
  const r=await check(source,{
    events:[[0,"付款",{object:["55美元"]}],[1,"退款",{subject:["退款单"]}]],
  });
  assert.equal(r.status,"success");
  assert.equal(r.execution.discardedDocumentAssertions,0);
});
test("号段包含实际动作或报告动作时不按文档规则猜测",async()=>{
  const source="付款单列出两笔账，出纳已付款。退款审批单写明预计金额61美元。";
  const r=await check(source,{
    events:[[0,"付款",{subject:["出纳"]}],[1,"写明",{subject:["退款审批单"],object:["61美元"]}]],
  });
  assert.equal(r.status,"success");
  assert.deepEqual(r.layers.events.result.items.map(x=>x.label),["付款","写明"]);
});

test("同一回包分开统计无源证据、无效句号和已验证候选，失败层不得保存",async()=>{
  const r=await check("阮宁寄送样刊。东林书社回复。",{
    relations:[[0,"寄送","阮宁","样刊"],[0,"寄送","阮宁","样刊"],[0,"寄送","虚构人","样刊"],[45,"回复","东林书社","样刊"]],
    events:[[0,"寄送",{subject:["阮宁"],object:["样刊"]}]],keywords:["样刊"],
  });
  assert.equal(r.status,"partialFailure");
  assert.equal(r.layers.relations.status,"failed");
  assert.equal(r.layers.relations.result,null);
  assert.deepEqual(r.layers.relations.error.issues,{sourceMismatch:1,invalidSentenceIndex:1});
  assert.deepEqual(r.execution.assertionDiagnostics.relations,{verified:1,rejected:2,uninspected:0});
  assert.equal(r.layers.events.status,"success");
  assert.equal(r.execution.networkCalls,1);
});

test("事件诊断只返回数字和错误码，不返回词面或把假设计为已验证",async()=>{
  const r=await check("如果答复齐备，馆方就会签发凭证。馆方归档材料。",{
    events:[[0,"签发凭证",{subject:["馆方"],object:["凭证"]}],
      [1,"归档",{subject:["馆方"],object:["伪造字段"]}]],
  });
  assert.equal(r.status,"failed");
  assert.equal(r.layers.events.result,null);
  assert.deepEqual(r.layers.events.error.issues,{conditionalEvent:1,sourceMismatch:1});
  assert.deepEqual(r.execution.assertionDiagnostics.events,{verified:0,rejected:2,uninspected:0});
  assert.doesNotMatch(JSON.stringify(r.execution.assertionDiagnostics),/馆方|伪造|凭证/);
});

test("诊断有固定上限，超出时不会谎称全部检查完",async()=>{
  const good=[0,"寄送","杭清","资料"], bad=[0,"寄送","杭清","虚构词"];
  const r=await check("杭清寄送资料。",{relations:[bad,...Array(174).fill(good)]});
  assert.equal(r.layers.relations.status,"failed");
  assert.equal(r.layers.relations.result,null);
  assert.deepEqual(r.execution.assertionDiagnostics.relations,{verified:1,rejected:1,uninspected:47});
});

test("失败回包的已验证候选不会写入缓存或替换下一次正确回包",async()=>{
  const text="吴宁发送报告。";
  const config={id:"fixture",apiKey:randomUUID(),model:"test",baseUrl:"https://example.org/v1",timeoutSeconds:10};
  const request={text,tasks:["relations"],requestId:randomUUID(),revisionId:randomUUID()};
  const good=[0,"发送","吴宁","报告"];
  let calls=0;
  const once=async raw=>annotate(request,config,{useCache:true,providerCall:async()=>{
    calls++; return {payload:{relations:raw},log:{}};
  }});
  const first=await once([good,[0,"发送","不存在的对象","报告"]]);
  assert.equal(first.status,"failed");
  assert.equal(first.layers.relations.result,null);
  const second=await once([good]);
  assert.equal(second.status,"success");
  assert.equal(second.layers.relations.result.items.length,1);
  assert.equal(second.execution.assertionDiagnostics,undefined);
  assert.equal(calls,2);
  const third=await once([]);
  assert.equal(third.layers.relations.result.items.length,1);
  assert.equal(calls,2);
});

test("从未、绝未、未予等明确否定不变成正向断言",async()=>{
  const source="供电站从未停电。馆方绝未闭馆。委员会未予批准展览。秘书处已经通知申请人。";
  const r=await check(source,{
    relations:[[2,"批准","委员会","展览"],[3,"通知","秘书处","申请人"]],
    events:[[0,"停电",{subject:["供电站"]}],[1,"闭馆",{subject:["馆方"]}],
      [2,"批准",{subject:["委员会"],object:["展览"]}],[3,"通知",{subject:["秘书处"],object:["申请人"]}]],
  });
  assert.equal(r.status,"success");
  assert.equal(r.execution.discardedNegatedAssertions,4);
  assert.deepEqual(r.layers.events.result.items.map(x=>x.label),["通知"]);
  assert.deepEqual(r.layers.relations.result.items.map(x=>x.label),["通知"]);
});
test("双重否定与后来真实发生的同一动作，不作为单向否定删除",async()=>{
  const dual=await check("说明这并非从未批准展览。",{
    events:[[0,"批准",{object:["展览"]}]],
  });
  assert.equal(dual.layers.events.status,"success");
  assert.equal(dual.execution.discardedNegatedAssertions,0);
  const both=await check("报道提到车站从未停电，但今天发生停电。",{
    events:[[0,"停电",{subject:["车站"],time:["今天"]}]],
  });
  assert.equal(both.layers.events.status,"success");
  assert.equal(both.execution.discardedNegatedAssertions,0);
});

test("唯一明确的向人借书证据可纠正借给方向，事件客体回到原书名",async()=>{
  const source="周四，陶寻从齐雅借了《潮汐观测》；次日，齐雅向陶寻借了《山谷地图》。";
  const r=await check(source,{
    relations:[[0,"借给","陶寻","齐雅"],[0,"借出","齐雅","陶寻"]],
    events:[[0,"借书",{subject:["陶寻"],object:["齐雅"],time:["周四"]}],
      [0,"借阅",{subject:["齐雅"],object:["陶寻"],time:["次日"]}]],
  });
  assert.equal(r.status,"success");
  assert.deepEqual(r.layers.relations.result.items.map(x=>[x.label,x.subject.itemText,x.object.itemText]),
    [["借","陶寻","齐雅"],["借","齐雅","陶寻"]]);
  assert.deepEqual(r.layers.events.result.items.map(x=>x.roles.object[0].itemText),["《潮汐观测》","《山谷地图》"]);
  for(const event of r.layers.events.result.items){
    const book=event.roles.object[0];
    assert.equal(Array.from(source).slice(book.spans[0].start,book.spans[0].end).join(""),book.itemText);
  }
});
test("一句有多笔同向借阅或另有实际借出时，不推断缺失位置",async()=>{
  const two="周四，陶寻从齐雅借了《潮汐观测》；次日，陶寻向齐雅借了《山谷地图》。";
  const ambiguous=await check(two,{relations:[[0,"借给","陶寻","齐雅"]]});
  assert.equal(ambiguous.layers.relations.status,"failed");
  const mixed="周四，陶寻从齐雅借了《潮汐观测》；陶寻把《山谷地图》借给齐雅。";
  const noGuess=await check(mixed,{relations:[[0,"借给","陶寻","齐雅"]]});
  assert.equal(noGuess.layers.relations.status,"failed");
  const explicit=await check(mixed,{relations:[[0,"借给",ref("陶寻",1),ref("齐雅",1)]]});
  assert.equal(explicit.layers.relations.result.items[0].label,"借给");
  const uncertain=await check(two,{events:[[0,"借阅",{subject:["陶寻"],object:["齐雅"]}]]});
  assert.equal(uncertain.layers.events.status,"failed");
});
test("没有精确书名或被否定的借阅不由专题规则自动翻转",async()=>{
  const {placeBorrowRoles}=await import("./grounding.js");
  for(const itemText of ["齐雅向陶寻借了工具。","齐雅没有向陶寻借了《潮汐观测》。"]){
    const raw={itemText,label:"借给",subject:"齐雅",object:"陶寻"};
    assert.deepEqual(placeBorrowRoles(raw,itemText),raw);
  }
});

test("状态记录中的未付款和未完成验收不能当成已发生", async () => {
  const text = "🙂财务组未付款给松岚印务。设备组尚未完成验收光谱仪。仓管员已归档验收单。";
  const result = await check(text, {
    events: [[0, "付款", { subject: ["财务组"], object: ["松岚印务"] }],
      [1, "验收", { subject: ["设备组"], object: ["光谱仪"] }],
      [2, "归档", { subject: ["仓管员"], object: ["验收单"] }]],
    relations: [[0, "付款", "财务组", "松岚印务"], [1, "验收", "设备组", "光谱仪"],
      [2, "归档", "仓管员", "验收单"]],
  });
  assert.equal(result.status, "success");
  assert.equal(result.execution.discardedNegatedAssertions, 4);
  for (const task of ["relations", "events"]) {
    assert.deepEqual(result.layers[task].result.items.map(row => row.label), ["归档"]);
    assert.equal(result.layers[task].result.items[0].spans[0].start,
      Array.from(text.slice(0,text.indexOf("仓管员"))).length);
  }
});

test("未开具和未完成签约是失败证据，不提升为成功空层", async () => {
  const result = await check("结算员未开具收据。采购部未完成签约。", {
    events: [[0, "开具", { subject: ["结算员"], object: ["收据"] }],
      [1, "签约", { subject: ["采购部"] }]],
    keywords: ["收据"],
  });
  assert.equal(result.status, "partialFailure");
  assert.equal(result.layers.events.error.code, "negatedEvent");
  assert.equal(result.layers.events.result, null);
  assert.equal(result.layers.keywords.status, "success");
});

test("双重否定、后续实际验收和普通的未字词面不靠状态规则猜测", async () => {
  const source = "并非未付款，财务组找到电子回执。设备组未完成验收，质检员随后完成验收。研究员整理未出版手稿。";
  const result = await check(source, { events: [
    [0, "付款", { subject: ["财务组"] }],
    [1, "验收", { subject: ["质检员"] }],
    [2, "整理", { subject: ["研究员"], object: ["未出版手稿"] }],
  ] });
  assert.equal(result.status, "success");
  assert.equal(result.execution.discardedNegatedAssertions, 0);
  assert.deepEqual(result.layers.events.result.items.map(row => row.roles.subject[0].itemText),
    ["财务组", "质检员", "研究员"]);
});

test("动作明明在原句时，不能把关系或事件挪到只有角色的另一句", async () => {
  const source = "顾冉签约了。宋闻回访松溪书社。";
  const result = await check(source, {
    relations: [[0, "签约", "宋闻", "松溪书社"]],
    events: [[0, "签约", { subject: ["宋闻"], object: ["松溪书社"] }]],
    keywords: ["回访"],
  });
  assert.equal(result.status, "partialFailure");
  for (const task of ["relations", "events"]) {
    assert.equal(result.layers[task].result, null);
    assert.equal(result.layers[task].error.code, "conflictingSentenceAction");
  }
  assert.equal(result.layers.keywords.status, "success");
});

test("角色与原动作同在唯一目标句时仍可恢复错句编号", async () => {
  const text = "顾冉签约了。🙂宋闻回访松溪书社。";
  const result = await check(text, {
    relations: [[0, "回访", "宋闻", "松溪书社"]],
    events: [[0, "回访", { subject: ["宋闻"], object: ["松溪书社"] }]],
  });
  assert.equal(result.status, "success");
  for (const task of ["relations", "events"]) {
    const [item] = result.layers[task].result.items;
    assert.equal(item.itemText, "🙂宋闻回访松溪书社。");
    assert.equal(item.spans[0].start, 6);
  }
});

test("相同角色在不同分句出现，唯一完整主谓宾可消歧", async () => {
  const r = await check("乔楚拜访白露，白露送别乔楚。", {
    relations: [[0,"拜访","乔楚","白露"]],
    events: [[0,"送别",{subject:["白露"],object:["乔楚"]}]],
    keywords: ["  白露 "],
  });
  assert.equal(r.status,"success");
  assert.equal(r.layers.relations.result.items[0].subject.spans[0].start,0);
  assert.equal(r.layers.events.result.items[0].roles.subject[0].spans[0].start,7);
  assert.equal(r.layers.keywords.result.items[0].itemText,"白露");
  const absent = await check("乔楚拜访白露。",{keywords:["拜会"]});
  assert.equal(absent.layers.keywords.error.code,"sourceMismatch");
});

test("带编号当事人不被模型返回的截断人名阻挡", async () => {
  const r=await check("原告秦某12，秦某12到庭。秦某未到。",{
    ner:[["秦某","PERSON",0,0],["秦某1","PERSON",0,1],["秦某","PERSON",1,0]],
  });
  assert.equal(r.status,"success");
  assert.deepEqual(r.layers.ner.result.items.map(i=>i.itemText),["秦某12","秦某12","秦某"]);
});

test("重复角色由唯一带时间连接词的主谓宾定位，保留引号与码点偏移",async()=>{
  const source="开场。\r\n🎓“方宁拜访了明川书社，随后明川书社回访方宁。”";
  const out=await check(source,{
    relations:[[1,"回访","明川书社","方宁"]],
    events:[[1,"回访",{subject:["明川书社"],object:["方宁"]}]],
  });
  for(const task of ["relations","events"]){
    assert.equal(out.layers[task].status,"success");
    const [row]=out.layers[task].result.items;
    const actor=row.roles?.subject[0]??row.subject, target=row.roles?.object[0]??row.object;
    assert.equal(actor.spans[0].start,Array.from(source.slice(0,source.lastIndexOf("明川书社"))).length);
    assert.equal(target.spans[0].start,Array.from(source.slice(0,source.lastIndexOf("方宁"))).length);
  }
});

test("同一动作出现两次时，显式客体位置和候选编号约束相应主体",async()=>{
  const source="乔楚拜访白露，乔楚拜访白露。";
  const out=await check(source,{
    relations:[[0,"拜访","乔楚",ref("白露",1)]],
    events:[[0,"拜访",{subject:["乔楚"],object:[0]}]],
  },{rows:[[4,6,"PERSON"]]});
  assert.equal(out.layers.relations.status,"success");
  assert.equal(out.layers.events.status,"success");
  assert.equal(out.layers.relations.result.items[0].subject.spans[0].start,7);
  assert.equal(out.layers.events.result.items[0].roles.subject[0].spans[0].start,0);
});

test("语义编号和逐字证据支持界面标签与枚举拼写变体，未知标签仍拒绝",async()=>{
  for(const [label,expected] of [["主题","TOPIC"],["列举分点","LIST_ITEM"],["说明","EXPLANATION"],
    ["总结","CONCLUSION"],["其他","OTHER"],[" list-item ","LIST_ITEM"],["List Item","LIST_ITEM"]]){
    for(const semantic of [{0:label},[["今日开会。",label,0]]]){
      const out=await check("今日开会。",{semantic});
      assert.equal(out.layers.semantic.status,"success",label);
      assert.equal(out.layers.semantic.result.items[0].label,expected);
    }
  }
  for(const label of ["UNSUPPORTED","原因","说明或总结","TOPIC/OTHER"]){
    const out=await check("今日开会。",{semantic:{0:label}});
    assert.equal(out.layers.semantic.error.code,"invalidLabel");
  }
});

test("重复时间地点只绑定到含完整事件的分句，不拼接邻句",async()=>{
  const source="周一李安在武汉交付画册，周一李安在武汉交付相机。";
  const roles={subject:"李安",location:"武汉",time:"周一",object:"相机"};
  const out=await check(source,{events:[[0,"交付",roles]]});
  assert.equal(out.layers.events.status,"success");
  const actual=out.layers.events.result.items[0].roles;
  for(const [name,word] of Object.entries(roles))
    assert.equal(actual[name][0].spans[0].start,source.lastIndexOf(word));
  for(const negative of [source.replace("画册","相机"),source.replace("交付相机","未交付相机"),
    source.replace("武汉交付相机","广州交付相机")]){
    const rejected=await check(negative,{events:[[0,"交付",roles]]});
    assert.equal(rejected.layers.events.status,"failed");
  }
});

test("连接词不能消除两处相同动作的歧义，显式位置也不能跨分句拼接",async()=>{
  const source="乔楚拜访白露，随后乔楚拜访白露。";
  const out=await check(source,{relations:[[0,"拜访","乔楚","白露"]],
    events:[[0,"拜访",{subject:"乔楚",object:"白露"}]]});
  for(const task of ["relations","events"])assert.equal(out.layers[task].error.code,"ambiguousRole");
  const mismatch=await check("乔楚拜访白露，白露送别乔楚。",{
    relations:[[0,"拜访","乔楚",ref("白露",1)]]});
  assert.equal(mismatch.layers.relations.error.code,"ambiguousRole");
});

test("混合模式语义编号映射在缓存复用后保持标签与码点，其他层失败时仍可用",async()=>{
  const input={text:"先说主题，再作说明。",tasks:["semantic","relations"],requestId:randomUUID(),revisionId:randomUUID()};
  const cfg={id:"fixture",apiKey:randomUUID(),model:"test",baseUrl:"https://example.org/v1",timeoutSeconds:10};
  const first=await annotate(input,cfg,{providerCall:async()=>({
    payload:{semanticLabels:{"1":"说明","0":"主题"},relations:[[0,"介绍","无源角色","主题"]]},log:{}
  })});
  validateResponse(input,first);
  assert.equal(first.layers.relations.status,"failed");
  const warm=await annotate({...input,tasks:["semantic"]},cfg,{providerCall:assert.fail});
  for(const out of [first,warm]){
    assert.deepEqual(out.layers.semantic.result.items.map(i=>[i.label,i.spans[0].start]),
      [["TOPIC",0],["EXPLANATION",5]]);
  }
  assert.equal(warm.execution.networkCalls,0);
});
