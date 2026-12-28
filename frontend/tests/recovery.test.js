import test from "node:test";
import assert from "node:assert/strict";
import { annotationRetryPlan, makeRetryChoice, sameHistoryView, chooseCandidate, indexDocumentStatus, documentStatus, executionSummary } from "../src/annotationPresentation.js";
import { createJobListPublisher } from "../src/api.js";
import { rawFromLayers, sourceDraftChanged } from "../src/manualDraft.js";

const doc = { id: "a", currentRevisionId: "r" };

test("usage separates local layer reuse, unknown provider usage and a measured zero", () => {
  const run = { networkCalls: 1, durationMs: 1580, requestedLayers: 10, reusedLayers: 6,
    cachedTokens: 75, promptTokens: 100 };
  assert.equal(executionSummary(run), "1.6 秒 · 远程 1 次 · 分块图层复用 6/10 · 输入缓存 75.0%");
  assert.match(executionSummary({ ...run, cachedTokens: null }), /输入缓存未知/);
  assert.match(executionSummary({ ...run, cachedTokens: 0 }), /输入缓存 0.0%/);
  assert.doesNotMatch(executionSummary({ ...run, networkCalls: 0 }), /输入缓存/);
  assert.equal(executionSummary(null), "");
});
const job = { id: "j", documentId: "a", revisionId: "r", state: "partialFailure", createdAt: "2026-12-12T10:00:00Z" };

test("reopen restores only the newest usable result on the same document revision", () => {
  const jobs = [{ ...job, documentId: "b" }, { ...job, revisionId: "old" },
    { ...job, state: "failed" }, job, { ...job, state: "success" }];
  assert.equal(chooseCandidate(doc, jobs), job);
  assert.equal(documentStatus(doc, jobs), "候选待保存");
  assert.equal(documentStatus(doc, [{ ...job, state: "running" }]), "标注中");
  assert.equal(chooseCandidate(doc, jobs.slice(0, 3)), null);
});

test("a prior or already saved candidate cannot displace a snapshot", () => {
  for (const snapshot of [{ createdAt: job.createdAt }, { createdAt: "invalid" },
    { createdAt: "2026-12-11T12:00:00Z", jobId: job.id }]) {
    assert.equal(chooseCandidate({ ...doc, snapshot }, [job]), null);
  }
  assert.equal(chooseCandidate({ ...doc, snapshot: { createdAt: "2026-12-10T10:00:00Z" } }, [job]), job);
});

test("manual drafts keep explicit repeated role positions and exclude failed layers", () => {
  const text = "🌱夏天。夏天。";
  const role = { itemText: "夏天", spans: [{ start: 4, end: 6 }] };
  const raw = rawFromLayers({
    semantic: { status: "failed", result: null },
    events: { status: "success", result: { items: [{
      itemText: "夏天。", label: "季节", spans: [{ start: 4, end: 7 }], roles: { time: [role] },
    }] } },
  }, text);
  assert.deepEqual(Object.keys(raw), ["events"]);
  assert.equal(raw.events[0].occurrence, 1);
  assert.deepEqual(raw.events[0].roles.time[0].occurrences, [1]);
});

test("only an explicitly opened failed NER job can be restored for manual review", () => {
  const failed = { ...job, state: "failed" };
  assert.equal(chooseCandidate(doc, [failed]), null);
  assert.equal(chooseCandidate(doc, [failed], failed.id), failed);
  assert.equal(chooseCandidate(doc, [failed], "other"), null);
  assert.equal(chooseCandidate({ ...doc, currentRevisionId: "changed" }, [failed], failed.id), null);
  assert.equal(chooseCandidate({ ...doc, snapshot: { createdAt: job.createdAt } }, [failed], failed.id), null);
});

test("only the explicitly opened interruption can restore its retry controls after refresh", () => {
  const interrupted = { ...job, state: "interrupted", previousJobId: "parent", response: null };
  assert.equal(chooseCandidate(doc, [interrupted], interrupted.id), interrupted);
  assert.equal(chooseCandidate(doc, [interrupted]), null);
  assert.equal(chooseCandidate(doc, [interrupted], "other"), null);
  for (const stale of [
    { ...doc, id: "other" }, { ...doc, currentRevisionId: "changed" },
    { ...doc, snapshot: { createdAt: job.createdAt } },
    { ...doc, snapshot: { createdAt: "2026-12-10T10:00:00Z", jobId: interrupted.id } },
  ]) assert.equal(chooseCandidate(stale, [interrupted], interrupted.id), null);
});

test("local suggestions are separate from accepted labels and input token reuse", () => {
  assert.match(executionSummary({localNlp:{engine:"hanlp-portable-1.8.6",hit:true,offered:2}}),/本地复用 · 提供 2 条候选/);
  assert.match(executionSummary({localNlp:{engine:"unavailable"}}),/不可用/);
});

test("title-only source edits require the same discard confirmation as text edits", () => {
  const editor = { originalTitle: "旧标题", title: "旧标题", originalText: "原文", text: "原文" };
  assert.equal(sourceDraftChanged(editor), false);
  assert.equal(sourceDraftChanged({ ...editor, title: "新标题" }), true);
  assert.equal(sourceDraftChanged({ ...editor, text: "新原文" }), true);
});

test("late history responses cannot reclaim a document after editing or selecting another view", () => {
  const owner = { documentId: "a", documentSequence: 1, historySequence: 3, editSession: 1, editorSession: 2 };
  assert.equal(sameHistoryView(owner, { ...owner }), true);
  assert.equal(sameHistoryView(owner, null), false);
  assert.equal(sameHistoryView(owner, { ...owner, documentId: "b" }), false);
  for (const field of ["documentSequence", "historySequence", "editSession", "editorSession"])
    assert.equal(sameHistoryView(owner, { ...owner, [field]: owner[field] + 1 }), false, field);
});

test("重试确认列出保留层、失败层和原供应商，不把进度当成最终结果", () => {
  const original = {
    ...job, provider: "origin", request: { tasks: ["pos", "ner"] },
    progress: { layers: { ner: { status: "success" } } },
    response: {
      effectiveTasks: ["segmentation", "pos", "ner"],
      layers: { segmentation: { status: "success" }, pos: { status: "failed" },
        ner: { status: "failed" }, keywords: { status: "notRequested" } },
    },
  };
  const plan = annotationRetryPlan(original, [{ id: "other", name: "当前选择" }, { id: "origin", name: "供应商甲" }]);
  assert.equal(plan.summary, "上次部分失败。保留：分词。重试：词性、命名实体。");
  assert.match(plan.destination, /供应商甲/);
  assert.doesNotMatch(plan.destination, /当前选择/);
  assert.match(annotationRetryPlan(original).destination, /origin/);
  assert.equal(annotationRetryPlan(null), null);
});

test("全失败不假称保留成功层，无回执包括分词依赖并提醒重复计费", () => {
  const failed = { ...job, state: "failed", request: { tasks: ["ner"] },
    response: { layers: { ner: { status: "failed" } } } };
  assert.equal(annotationRetryPlan(failed).summary, "上次失败。重试：命名实体。");
  const interrupted = { ...job, state: "interrupted", request: { tasks: ["pos"] } };
  const plan = annotationRetryPlan(interrupted);
  assert.match(plan.summary, /没有完整回执/);
  assert.match(plan.summary, /词性、分词/);
  assert.match(plan.summary, /可能重复计费/);
});

test("只剩分段时明确本地重试，不误报远程发送", () => {
  const plan = annotationRetryPlan({ ...job, request: { tasks: ["ner", "paragraphs"] },
    response: { layers: { ner: { status: "success" }, paragraphs: { status: "failed" } } } });
  assert.match(plan.summary, /保留：命名实体。重试：原文分段/);
  assert.match(plan.destination, /本地/);
  assert.doesNotMatch(plan.destination, /发送至/);
});

test("置顶摘要只显示本篇当前修订的任务状态", () => {
  const pinned = { ...doc, title: "旧置顶", currentSnapshotId: null, rowVersion: 2 };
  const older = { ...job, revisionId: "previous" };
  assert.equal(documentStatus(pinned, [older]), "待标注");
  for (const state of ["queued", "running"])
    assert.equal(documentStatus(pinned, [older, { ...job, state }]), "标注中");
  for (const state of ["success", "partialFailure"])
    assert.equal(documentStatus(pinned, [older, { ...job, state }]), "候选待保存");
  assert.equal(documentStatus({ ...pinned, currentSnapshotId: "snapshot" }, [job]), "已保存");
});

test("慢轮询和慢刷新都不能覆盖更新的运行中任务", async () => {
  const active = { ...job, id: "new", state: "running" };
  const previous = { ...job, state: "success" };
  for (const slowRefresh of [true, false]) {
    const writes = [];
    const begin = createJobListPublisher(rows => writes.push(rows));
    const delayed = Promise.withResolvers();
    async function refresh(rows, meta) {
      const publish = begin();
      const [list] = await Promise.all([rows, meta]);
      publish(list);
    }
    async function poll(rows) {
      const publish = begin();
      publish(await rows);
    }
    const first = slowRefresh ? refresh([previous], delayed.promise) : poll(delayed.promise);
    if (slowRefresh) await poll([active, previous]);
    else await refresh([active, previous]);
    delayed.resolve([previous]);
    await first;
    assert.deepEqual(writes, [[active, previous]]);
    assert.equal(documentStatus(doc, writes.at(-1)), "标注中");
  }
});

test("任务列表回包异常保留可用列表，后续轮询仍能恢复", () => {
  const writes = [];
  const begin = createJobListPublisher(rows => writes.push(rows));
  const earlier = begin();
  assert.throws(() => begin()({}), /任务列表不完整/);
  earlier([job]);
  assert.deepEqual(writes, [[job]]);
  begin()([]);
  assert.deepEqual(writes, [[job], []]);
});

test("UIE candidates have a distinct count rather than being counted twice",()=>{
  const summary=executionSummary({localNlp:{engine:"hanlp-portable-1.8.6",offered:5,uie:{state:"ready",offered:2}}});
  assert.match(summary,/HanLP 本地分析 · 提供 3 条候选/);
  assert.match(summary,/UIE 候选 2 条/);
  assert.doesNotMatch(summary,/5 条/);
});

test("list status preserves document, revision, newest job and saved snapshot precedence", () => {
  const rows = [doc, { ...doc, id: "b" }, { ...doc, id: "c", currentSnapshotId: "saved" }, { ...doc, id: "d" }];
  const jobs = [{ ...job, revisionId: "old" }, { ...job, state: "running" }, job,
    { ...job, documentId: "b" }, { ...job, documentId: "c" }, { ...job, documentId: "other" }];
  const statuses = indexDocumentStatus(rows, jobs);
  assert.deepEqual([...statuses.values()], ["标注中", "候选待保存", "已保存", "待标注"]);
  assert.deepEqual([...statuses.values()], rows.map(row => documentStatus(row, jobs)));
});

test("失败层补跑按本次选择展示保留范围和外发对象，三种原模式均不继承授权", () => {
  const providers=[{id:"a",name:"甲模型"},{id:"b",name:"乙模型"}];
  const source={...job,request:{tasks:["keywords","events","relations"]},response:{layers:{
    keywords:{status:"success"},events:{status:"failed"},relations:{status:"failed"}}}};
  for(const originalMode of ["local","hybrid","model"]) {
    const original={...source,provider:originalMode==="local"?"local":"a",
      request:{...source.request,mode:originalMode,remoteConsent:true,autoRepair:true}};
    const initial=makeRetryChoice(original,providers,"b");
    assert.equal(initial.mode,originalMode);assert.equal(initial.provider,originalMode==="local"?"b":"a");
    assert.equal(initial.remoteConsent,false);assert.equal(initial.autoRepair,false);
    const snapshot=JSON.stringify(original);
    for(const mode of ["local","hybrid","model"]) {
      const plan=annotationRetryPlan(original,providers,{mode,provider:"b"});
      assert.equal(plan.localOnly,mode==="local");
      assert.match(plan.summary,/保留：关键词。重试：事件、关系。/);
      assert.match(plan.destination,mode==="local"?/不调用远程模型/:/乙模型/);
      assert.doesNotMatch(plan.destination,/甲模型/);
    }
    assert.equal(JSON.stringify(original),snapshot);
  }
  assert.deepEqual(makeRetryChoice({provider:"removed",request:{mode:"model"}},[],"gone"),
    {mode:"model",provider:"",remoteConsent:false,autoRepair:false});
  assert.match(annotationRetryPlan(source,[],{mode:"model",provider:""}).destination,/请先选择/);
});

test("失败的仅是分段时，任一补跑方式均不会要求外发", () => {
  const original={...job,provider:"local",request:{mode:"local",tasks:["keywords","paragraphs"]},
    response:{layers:{keywords:{status:"success"},paragraphs:{status:"failed"}}}};
  for (const mode of ["local","hybrid","model"]) {
    const plan=annotationRetryPlan(original,[],{mode,provider:""});
    assert.equal(plan.localOnly,true);assert.match(plan.destination,/不调用远程模型/);
  }
});

test("interrupted linked retry describes verified ancestry without claiming every original layer must rerun",()=>{
  const plan=annotationRetryPlan({id:"child",previousJobId:"prior",state:"interrupted",request:{mode:"model",tasks:["pos","paragraphs"]},response:null});
  assert.match(plan.summary,/保留最近可核实的成功层/);assert.match(plan.summary,/可能重复计费/);assert.doesNotMatch(plan.summary,/重新处理：/);
});

test("partial local entity head coverage is visible and is not presented as a whole-document scan",()=>{
  const localNerCoverage={state:"partial",incompleteHeads:["ORGANIZATION"]};
  assert.match(executionSummary({mode:"local",localNerCoverage}),/实体覆盖可能不全/);
  assert.doesNotMatch(executionSummary({mode:"model",localNerCoverage}),/实体覆盖可能不全/);
});

test("当前修订的服务端标注状态独立于最近任务是否仍在列表中",()=>{
  assert.equal(documentStatus({...doc,annotationState:"candidate"},[]),"候选待保存");
  assert.equal(documentStatus({...doc,annotationState:"pending"},[job]),"待标注");
  assert.equal(documentStatus({...doc,annotationState:"pending"},[{...job,state:"running"}]),"标注中");
  assert.equal(documentStatus({...doc,annotationState:"saved"},[]),"已保存");
});
