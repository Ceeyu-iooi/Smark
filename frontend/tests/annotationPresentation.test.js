import assert from "node:assert/strict";
import test from "node:test";
import { frequencyGroups } from "../src/annotationPresentation.js";
import {
  annotationRetryPlan,
  jobFailureSummary,
  extractionLayerState,
  selectableAnnotationLayers,
  isExperimentalLocalLayer,
  resolveDisplayLayers,
  draftEntityReview,
  draftFailedBlockEntities,
  reviewLocation,
  buildSegments,
  sourcePositions,
  visualBreaks,
} from "../src/annotationPresentation.js";

test("frequency categories retain all exact occurrences and ignore duplicated positions", () => {
  const items = [
    {
      itemId: "1",
      itemText: "林晓",
      label: "PROPN",
      spans: [{ start: 0, end: 2 }],
    },
    {
      itemId: "2",
      itemText: "周宁",
      label: "PROPN",
      spans: [{ start: 3, end: 5 }],
    },
    {
      itemId: "3",
      itemText: "林晓",
      label: "PROPN",
      spans: [{ start: 6, end: 8 }],
    },
    {
      itemId: "4",
      itemText: "林晓",
      label: "PROPN",
      spans: [{ start: 6, end: 8 }],
    },
  ];
  assert.equal(frequencyGroups(items, "label")[0].count, 3);
  assert.equal(
    frequencyGroups(items, "term").find((group) => group.text === "林晓").count,
    2,
  );
  assert.equal(frequencyGroups(items, "label")[0].items.length, 4);
});

test("new pending inference never reports saved layers as returned progress", () => {
  const saved = {
    layers: { ner: { status: "success" }, pos: { status: "success" } },
  };
  assert.deepEqual(
    resolveDisplayLayers(
      null,
      { state: "queued", response: null, progress: null },
      saved,
    ),
    {},
  );
  const partial = { segmentation: { status: "success" } };
  assert.deepEqual(
    resolveDisplayLayers(
      null,
      { state: "running", progress: { layers: partial } },
      saved,
    ),
    partial,
  );
});
test("historical empty layers remain distinct from a candidate and current results", () => {
  assert.deepEqual(
    resolveDisplayLayers(
      { layers: {} },
      { response: { layers: { ner: { status: "success" } } } },
      { layers: { pos: { status: "success" } } },
    ),
    {},
  );
});

test("sweep preserves repeated overlapping highlights and exact source", () => {
  const keyword = {
    itemId: "k",
    task: "keywords",
    spans: [
      { start: 0, end: 2 },
      { start: 1, end: 3 },
    ],
  };
  const entity = {
    itemId: "n",
    task: "ner",
    label: "PERSON",
    spans: [{ start: 2, end: 4 }],
  };
  const result = buildSegments("哈哈哈😀", [keyword, entity], [2]);
  assert.equal(result.map((segment) => segment.text).join(""), "哈哈哈😀");
  assert.equal(result.find((segment) => segment.start === 2).matches.length, 2);
  assert.equal(result.find((segment) => segment.start === 3).matches.length, 1);
  assert.equal(result.find((segment) => segment.start === 2).breakBefore, true);
});

test("manual occurrence lookup includes overlapping source phrases", () => {
  assert.deepEqual(sourcePositions("哈哈哈", "哈哈"), [0, 1]);
  assert.deepEqual(sourcePositions("😀哈哈哈", "哈哈"), [1, 2]);
});

test("visual breaks come only from the paragraphs layer, never from semantic interiors", () => {
  const layers = {
    paragraphs: {
      result: {
        items: [
          { spans: [{ start: 0, end: 6 }] },
          { spans: [{ start: 6, end: 13 }] },
        ],
      },
    },
    semantic: {
      result: {
        items: [
          { spans: [{ start: 2, end: 5 }] },
          { spans: [{ start: 9, end: 12 }] },
        ],
      },
    },
  };
  assert.deepEqual(visualBreaks(layers, ["paragraphs", "semantic"]), [6]);
  // 语义层开启与否不改变换行结果。
  assert.deepEqual(visualBreaks(layers, ["paragraphs"]), [6]);
  // 只开启语义层时不产生任何段落换行。
  assert.deepEqual(visualBreaks(layers, ["semantic"]), []);
});

test("visual breaks ignore paragraph starts at zero and duplicate boundaries", () => {
  const layers = {
    paragraphs: {
      result: {
        items: [
          { spans: [{ start: 0, end: 4 }] },
          { spans: [{ start: 4, end: 8 }] },
          { spans: [{ start: 4, end: 9 }] },
        ],
      },
    },
  };
  assert.deepEqual(visualBreaks(layers, ["paragraphs"]), [4]);
  assert.deepEqual(visualBreaks({}, ["paragraphs"]), []);
});

test("semantic segments inside one paragraph are highlighted without adding a break", () => {
  const text = "被告承认收到货款。原告主张利息。";
  const paragraphBreaks = visualBreaks(
    { paragraphs: { result: { items: [{ spans: [{ start: 0, end: 9 }] }] } } },
    ["paragraphs"],
  );
  const segments = buildSegments(
    text,
    [{ itemId: "s", task: "semantic", spans: [{ start: 2, end: 5 }] }],
    paragraphBreaks,
  );
  assert.equal(segments.map((segment) => segment.text).join(""), text);
  const highlighted = segments.filter((segment) =>
    segment.matches.some((item) => item.task === "semantic"),
  );
  assert.ok(highlighted.length >= 1, "语义片段仍以 mark-semantic 呈现");
  assert.ok(
    highlighted.every((segment) => segment.start > 0 ? !segment.breakBefore : true),
    "语义内部边界不得产生视觉换行",
  );
});

test("失败或中断且无逐层回执时不继续等待；未选择的层不继承任务失败", () => {
  for (const state of ["interrupted", "failed", "partialFailure"]) {
    const missing = extractionLayerState(null, true, state);
    assert.equal(missing.status, "unavailable");
    assert.match(missing.description, /未收到该层结果/);
    assert.equal(extractionLayerState(null, false, state).status, "notRequested");
  }
  assert.equal(extractionLayerState(null, true, null).status, "notRequested");
});

test("索引卡片区分等待、未通过校验和成功但零条的结果", () => {
  for (const state of ["queued", "running"])
    assert.equal(extractionLayerState(null, true, state).status, "waiting");
  const failed = extractionLayerState({ status: "failed" }, true, "running");
  assert.equal(failed.status, "failed");
  assert.match(failed.description, /未通过校验/);
  assert.deepEqual(extractionLayerState({ status: "success", result: { items: [] } }, true, "partialFailure"),
    { status: "success", description: "0 项" });
});


test("the six experimental layers are selectable locally without changing other modes", () => {
  const stable = ["segmentation", "pos", "ner", "keywords", "paragraphs"];
  const trial = ["events", "relations", "semantic", "sentiment", "intent", "errors"];
  const tasks = [...stable, ...trial, "future"];
  assert.deepEqual(selectableAnnotationLayers(tasks, "local"), [...stable, ...trial]);
  assert.deepEqual(tasks.filter(isExperimentalLocalLayer), trial);
  for (const mode of ["model", "hybrid"]) assert.deepEqual(selectableAnnotationLayers(tasks, mode), tasks);
});

test("an explicit local abstention is not shown as a validated zero or a provider failure", () => {
  const message="原文包含虚构叙述，未将情节标为现实事实。需要标注情节时，请手动圈选。";
  const blocked={status:"failed",error:{code:"localNoEvidence",message}};
  for(const task of ["events","relations"]) {
    assert.deepEqual(extractionLayerState(blocked,true,"failed",task),{status:"noEvidence",description:message});
    const other={status:"failed",error:{code:"localNoEvidence",message:"arbitrary"}};
    assert.doesNotMatch(extractionLayerState(other,true,"failed",task).description,/arbitrary/);
  }
  assert.notEqual(extractionLayerState(blocked,true,"failed","intent").description,message);
  const result = extractionLayerState({ status: "failed", error: { code: "localNoEvidence" } }, true, "partialFailure");
  assert.equal(result.status, "noEvidence");
  assert.match(result.description, /证据/);
  assert.equal(extractionLayerState({ status: "failed", error: { code: "invalidLabel" } }, true, "failed").status, "failed");
  assert.equal(extractionLayerState({ status: "success", result: { items: [] } }, true, "success").status, "success");
});

test("local abstentions distinguish proofreading, missing anchors and incomplete coverage", () => {
  const failed = { status: "failed", error: { code: "localNoEvidence" } };
  const messages = ["errors", "relations", "events", "semantic", "intent", "sentiment"]
    .map(task => extractionLayerState(failed, true, "partialFailure", task).description);
  assert.equal(new Set(messages).size, 6);
  assert.match(messages[0], /校对/);
  assert.match(messages[1], /主体与客体/);
  assert.match(messages[5], /整篇/);
});

test("only automatic local rule results show a rule source", () => {
  const layer = { status: "success", attempts: [{ provider: "local", model: "localRules" }],
    result: { producerKind: "automatic", items: [{}] } };
  assert.equal(extractionLayerState(layer, true, "success", "relations").description, "1 项 · 本地规则");
  const scan = {...layer,result:{producerKind:"automatic",items:[]}};
  assert.match(extractionLayerState(scan, true, "success", "errors").description, /已检查，未检出/);
  assert.doesNotMatch(extractionLayerState(scan, true, "success", "relations").description, /未检出/);
  layer.result.producerKind = "manual";
  assert.equal(extractionLayerState(layer, true, "success", "relations").description, "1 项");
});


test("retained entity review is available only for the active, writable exact revision", () => {
  const doc = { id: "doc", currentRevisionId: "v", revision: { textBody: "🌿黎亚寄件。" } };
  const review = { rows: [{itemText:"黎亚", label:"PERSON", occurrence:0}], retainedFromPreviousAttempt:true };
  const job = { documentId:"doc", revisionId:"v", request:{text:doc.revision.textBody},
    response:{layers:{ner:{status:"failed"}}, entityReview:review} };
  const active={historical:false, canAnnotate:true};
  assert.equal(draftEntityReview(doc,job,active),review);
  assert.equal(draftEntityReview(doc,job,{...active,historical:true}),null);
  assert.equal(draftEntityReview(doc,job,{...active,canAnnotate:false}),null);
  assert.equal(draftEntityReview({...doc,archived:true},job,active),null);
  assert.equal(draftEntityReview(doc,{...job,documentId:"other"},active),null);
  assert.equal(draftEntityReview(doc,{...job,revisionId:"old"},active),null);
  assert.equal(draftEntityReview(doc,{...job,request:{text:"黎亚寄件。"}},active),null);
  assert.equal(draftEntityReview(doc,{...job,response:{...job.response,layers:{ner:{status:"success"}}}},active),null);
});


test("unreadable-block local suggestions are separate, exact review locations", () => {
  const text="🌱林乔问路。\r\n林乔来到展厅。", options={historical:false,canAnnotate:true};
  const doc={id:"doc",currentRevisionId:"v",revision:{textBody:text}};
  const row={itemText:"林乔",label:"PERSON",occurrence:1,start:8,end:10};
  const reply={execution:{mode:"hybrid"},layers:{ner:{status:"failed"}},
    failedBlockEntityReview:{source:"local-unreadable-block",rows:[row]}};
  const job={documentId:"doc",revisionId:"v",request:{text,mode:"hybrid"},response:reply};
  assert.deepEqual(draftFailedBlockEntities(doc,job,options),[row]);
  assert.equal(draftEntityReview(doc,job,options),null);
  assert.deepEqual(reviewLocation(text,row),{start:8,end:10,text:"林乔"});
  assert.equal(reviewLocation(text,{...row,start:1,end:3}),null);
  assert.equal(reviewLocation(text,{...row,occurrence:7}),null);
  assert.deepEqual(draftFailedBlockEntities(doc,{...job,revisionId:"old"},options),[]);
  assert.deepEqual(draftFailedBlockEntities(doc,job,{...options,canAnnotate:false}),[]);
  assert.deepEqual(draftFailedBlockEntities(doc,job,{...options,historical:true}),[]);
  assert.deepEqual(draftFailedBlockEntities(doc,{...job,response:{...reply,execution:{mode:"model"}}},options),[]);
});

test("中断重试只按服务端核对的待处理层决定本地分段，拒绝无关或不完整的计划", () => {
  const job={id:"child",documentId:"doc",revisionId:"rev",previousJobId:"parent",
    state:"interrupted",request:{mode:"model",tasks:["ner","paragraphs"]},response:null};
  const plan={jobId:"child",documentId:"doc",revisionId:"rev",hasReceipt:true,
    retained:["ner"],pending:["paragraphs"]};
  for (const mode of ["local","hybrid","model"]) {
    const ui=annotationRetryPlan(job,[],{mode},plan);
    assert.equal(ui.verified,true);assert.equal(ui.localOnly,true);
    assert.match(ui.summary,/保留：命名实体。重试：原文分段/);
  }
  for (const changes of [{documentId:"other"},{revisionId:"older"},{hasReceipt:false},
    {retained:[]},{retained:["ner","paragraphs"]},{pending:["paragraphs","semantic"]}])
    assert.equal(annotationRetryPlan(job,[],{mode:"model"},{...plan,...changes}).verified,false);
  const remote=annotationRetryPlan(job,[],{mode:"model"},{...plan,pending:["ner"],retained:["paragraphs"]});
  assert.equal(remote.verified,true);assert.equal(remote.localOnly,false);
});


test("job failure distinguishes service interruption, timeout and unavailable without showing unknown source content", () => {
  assert.match(jobFailureSummary({state:"interrupted"}), /服务中断/);
  assert.match(jobFailureSummary({state:"failed",errorMessage:"调用超时，未自动重发；请核对后显式重试。"}), /整体调用超时/);
  assert.match(jobFailureSummary({state:"failed",errorMessage:"调用未完成，未自动重发。"}), /结果提交中断/);
  assert.match(jobFailureSummary({state:"failed",errorMessage:"智能体暂不可用，请检查本地 Node.js 与模型配置。"}), /智能体暂不可用/);
  assert.doesNotMatch(jobFailureSummary({state:"failed",errorMessage:"私人原文或供应商密钥"}), /私人原文|密钥/);
  assert.equal(jobFailureSummary({state:"success"}), "");
});
