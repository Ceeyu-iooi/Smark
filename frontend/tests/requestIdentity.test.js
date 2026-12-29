import assert from "node:assert/strict";
import test from "node:test";
import { webcrypto } from "node:crypto";
import { createRequestId, createAnnotationSubmitter } from "../src/requestIdentity.js";

test("混合重试按当前勾选单独授权，切换补跑选项不得复用旧回执", async () => {
  const sent = [];
  const args = {documentId:"doc",revisionId:"rev",previousJobId:"old",mode:"hybrid",remoteConsent:true};
  const submit = createAnnotationSubmitter(async (path,body)=>{
    sent.push({path,body});
    return {...args,id:body.requestId,request:{autoRepair:body.autoRepair===true}};
  },async()=>null,()=>String(sent.length+1));
  assert.equal(await submit({...args,autoRepair:true}),"1");
  assert.equal(await submit({...args,autoRepair:true}),"1");
  assert.equal(await submit({...args,autoRepair:false}),"2");
  assert.equal(sent[0].path,"/jobs/old/retry");
  assert.equal(sent[0].body.autoRepair,true);
  assert.equal(sent[1].body.autoRepair,undefined);
  const modelSubmit=createAnnotationSubmitter(async(_,body)=>{sent.push({body});return {...args,id:body.requestId,request:body};},assert.fail,()=>"model-1");
  await modelSubmit({...args,mode:"model",autoRepair:true});
  assert.equal(sent[2].body.autoRepair,true);
  const rejected = createAnnotationSubmitter(async (_,body)=>({...args,id:body.requestId,request:{autoRepair:false}}),
    async()=>null,()=>"lost");
  await assert.rejects(rejected({...args,autoRepair:true}), {code:"unconfirmedSubmission"});
});

test("LAN HTTP without randomUUID still produces distinct valid v4 request identities", () => {
  const insecureContextCrypto = {
    getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
  };
  const values = Array.from({ length: 50 }, () =>
    createRequestId(insecureContextCrypto),
  );
  assert.equal(new Set(values).size, values.length);
  for (const value of values)
    assert.match(
      value,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
});

test("secure contexts retain the browser native UUID implementation", () => {
  assert.equal(
    createRequestId({ randomUUID: () => "native-identity" }),
    "native-identity",
  );
});

const input = { documentId: "doc", revisionId: "rev", tasks: ["ner"], provider: "fixture" };
const receipt = (id, request = input) => ({
  id, documentId: request.documentId, revisionId: request.revisionId,
  previousJobId: request.previousJobId, provider: request.provider, request: { tasks: request.tasks },
});

test("丢失回包时仅按原编号读回任务，普通标注和失败重试都不自动重发", async () => {
  for (const previousJobId of [undefined, "previous"]) {
    const request = { ...input, previousJobId };
    const calls = [];
    const submit = createAnnotationSubmitter(async (path, body) => {
      calls.push([path, body.requestId, body.remoteConsent]);
      throw new TypeError("offline");
    }, async path => {
      calls.push(path);
      return receipt("same", request);
    }, () => "same");
    assert.equal(await submit(request), "same");
    assert.deepEqual(calls, [
      [previousJobId ? "/jobs/previous/retry" : "/jobs", "same", true], "/jobs/same",
    ]);
  }
});

test("回执暂时无法确认时，显式重提沿用原编号，批内已受理项不再提交", async () => {
  const calls = [];
  let issued = 0;
  const second = { ...input, documentId: "second" };
  const submit = createAnnotationSubmitter(async (_, body) => {
    calls.push(body.requestId);
    if (calls.length === 2) throw new TypeError("offline");
    return receipt(body.requestId, body);
  }, async () => { throw new TypeError("offline"); }, () => String(++issued));
  assert.equal(await submit(input), "1");
  await assert.rejects(submit(second), { code: "unconfirmedSubmission" });
  assert.equal(await submit(input), "1");
  assert.equal(await submit(second), "2");
  assert.deepEqual(calls, ["1", "2", "2"]);
});

test("不同修订、供应商、图层顺序和重试来源分别使用独立请求编号", async () => {
  const calls = [];
  let issued = 0;
  const submit = createAnnotationSubmitter(async (_, body) => {
    calls.push(body.requestId);
    return {};
  }, async () => ({}), () => String(++issued));
  for (const change of [{}, { revisionId: "r2" }, { provider: "alt" },
    { tasks: ["ner", "pos"] }, { tasks: ["pos", "ner"] },
    { previousJobId: "j1" }, { previousJobId: "j2" }, {}])
    await assert.rejects(submit({ ...input, ...change }), { code: "unconfirmedSubmission" });
  assert.deepEqual(calls, ["1", "2", "3", "4", "5", "6", "7", "1"]);
});

test("不采信错误文档、来源任务或层的回执，明确拒绝则保留服务端原错误", async () => {
  for (const change of [{ documentId: "other" }, { previousJobId: "other" }, { tasks: ["pos"] }]) {
    const wrong = receipt("id", { ...input, ...change });
    const submit = createAnnotationSubmitter(async () => wrong, async () => wrong, () => "id");
    await assert.rejects(submit(input), { code: "unconfirmedSubmission" });
  }
  let reads = 0;
  const error = Object.assign(new Error("旧修订"), { status: 409, code: "staleRevision" });
  const denied = createAnnotationSubmitter(async () => { throw error; }, () => { reads++; });
  await assert.rejects(denied(input), error);
  assert.equal(reads, 0);
});

test("自动补跑授权进入请求身份；不能接受没有该授权的回执", async () => {
  const ids = [], calls = [];
  let issued = 0;
  const submit = createAnnotationSubmitter(async (_, body) => {
    calls.push(body);
    return { ...receipt(body.requestId, body), request:{tasks:body.tasks,autoRepair:body.autoRepair} };
  }, assert.fail, () => String(++issued));
  ids.push(await submit(input), await submit({...input,autoRepair:true}), await submit({...input,autoRepair:true}));
  assert.deepEqual(ids, ["1","2","2"]);
  assert.equal(calls[0].autoRepair, undefined);
  assert.equal(calls[1].autoRepair, true);
  const without = receipt("same");
  const reject = createAnnotationSubmitter(async()=>without, async()=>without, () => "same");
  await assert.rejects(reject({...input,autoRepair:true}), {code:"unconfirmedSubmission"});
});

test("本地与远程标注请求身份隔离，本地提交不携带远程同意", async () => {
  let next=0;
  const sent=[];
  const submit=createAnnotationSubmitter(async(path,payload)=>{
    sent.push(payload);
    return {id:payload.requestId,documentId:payload.documentId,revisionId:payload.revisionId,
      provider:payload.provider,request:payload};
  },async()=>null,()=>`mode-${++next}`);
  const common={documentId:"doc",revisionId:"revision",tasks:["ner"]};
  await submit({...common,provider:"local",mode:"local",remoteConsent:false});
  await submit({...common,provider:"aliyun",mode:"hybrid"});
  await submit({...common,provider:"aliyun",mode:"model"});
  assert.deepEqual(sent.map(x=>[x.requestId,x.mode,x.remoteConsent]),[
    ["mode-1","local",false],["mode-2","hybrid",true],["mode-3","model",true],
  ]);
});

test("同一失败任务可从任意上次模式切到任一模式，模式或供应商变化需独立请求，且不提交任务列表", async () => {
  const sent = [];
  const submit = createAnnotationSubmitter(async (path,body) => {
    sent.push({path,body});
    return {id:body.requestId,documentId:"doc",revisionId:"rev",previousJobId:"failed-layers",
      provider:body.provider,request:{mode:body.mode,autoRepair:body.autoRepair}};
  },assert.fail,() => 'r'+(sent.length+1));
  const common={documentId:"doc",revisionId:"rev",previousJobId:"failed-layers",tasks:["pos","ner"]};
  const run=(mode,provider) => submit({...common,mode,provider,remoteConsent:mode!=="local"});
  assert.deepEqual([await run("local","local"), await run("hybrid","vendor_a"),await run("model","vendor_a"),
    await run("model","vendor_b"), await run("local","local")],["r1","r2","r3","r4","r1"]);
  assert.deepEqual(sent.map(x=>[x.path,x.body.mode,x.body.provider,x.body.remoteConsent]),[
    ["/jobs/failed-layers/retry","local","local",false],["/jobs/failed-layers/retry","hybrid","vendor_a",true],
    ["/jobs/failed-layers/retry","model","vendor_a",true],["/jobs/failed-layers/retry","model","vendor_b",true]
  ]);
  for (const {body} of sent) for (const forbidden of ["tasks","text","revisionId","batchId"])
    assert.equal(forbidden in body,false);
});

test("重试丢回包不得认领另一模式或供应商的任务，不自动补发", async () => {
  const args={documentId:"doc",revisionId:"rev",previousJobId:"old",provider:"vendor_a",mode:"model",remoteConsent:true};
  for (const change of [{ provider:"vendor_b" }, {request:{mode:"hybrid"}}, {request:{mode:"local"}}, {request:{}}]) {
    let posts=0,reads=0;
    const submit=createAnnotationSubmitter(async()=>{posts++;throw new Error("lost");},
      async()=>{reads++;return {...args,id:"r1",request:{mode:"model"},...change};},()=>"r1");
    await assert.rejects(submit(args),{code:"unconfirmedSubmission"});
    assert.equal(posts,1);assert.equal(reads,1);
  }
});


test("明确维护拒绝时同一次点击等健康门闩开放，保持原始编号、模式与授权", async () => {
  for (const mode of ["local", "hybrid"]) {
    const calls = [], requests = [], waits = [];
    let probes = 0;
    const submit = createAnnotationSubmitter(async (_,body) => {
      requests.push(structuredClone(body));
      if (requests.length === 1) throw Object.assign(new Error("maintenance"),{status:503,code:"releaseDraining"});
      return {...receipt(body.requestId,body),request:body};
    }, async path => {
      calls.push(path);
      if (++probes === 1) return {status:"ready",annotationAdmission:"draining"};
      if (probes === 2) throw Object.assign(new Error("restart"),{status:502});
      if (probes === 3) return {status:"ready"};
      return {status:"ready",annotationAdmission:"open"};
    }, () => "same-id", async ms => waits.push(ms));
    assert.equal(await submit({...input,mode,remoteConsent:mode!=="local",autoRepair:mode!=="local"}),"same-id");
    assert.equal(requests.length,2);
    assert.deepEqual(requests[0],requests[1]);
    assert.deepEqual(calls,["/health","/health","/health","/health"]);
    assert.deepEqual(waits,[5000,5000,5000,5000]);
  }
});

test("维护等待上限后不重发；开放之后丢失回执也只读原请求编号",async()=>{
  const refusal = Object.assign(new Error("maintenance"),{status:503,code:"releaseDraining"});
  let posts=0,probes=0;
  const stalled=createAnnotationSubmitter(async()=>{posts++;throw refusal;},async()=>{probes++;return {status:"ready",annotationAdmission:"drained"};},()=>"one",async()=>{});
  await assert.rejects(stalled(input),{code:"releaseDraining"});
  assert.equal(posts,1);assert.equal(probes,36);
  posts=0;const reads=[];
  const lost=createAnnotationSubmitter(async()=>{if(++posts===1)throw refusal;throw new TypeError("network");},async path=>{reads.push(path);return path==="/health"?{status:"ready",annotationAdmission:"open"}:receipt("one");},()=>"one",async()=>{});
  assert.equal(await lost(input),"one");assert.equal(posts,2);assert.deepEqual(reads,["/health","/jobs/one"]);
});
