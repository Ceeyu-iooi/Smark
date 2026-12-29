import test from "node:test";
import assert from "node:assert/strict";
import { annotate } from "./agent.js";
import { validateResponse } from "./contract.js";
import { groundEntities } from "./modelOutput.js";
import { sourceSentences } from "./grounding.js";

const config = { id:"fixture", model:"test", baseUrl:"https://example.invalid", apiKey:"offline", timeoutSeconds:10 };
const items = (out, task) => out.layers[task].result.items;
const run = async (text, tasks, payload, mode="hybrid") => {
  const req = { text, tasks, mode, requestId:"test", revisionId:"synthetic" };
  const out = await annotate(req, config, { mode, useCache:false,
    providerCall: async (_, _text, _tasks, context) => ({
      payload: typeof payload === "function" ? payload(context) : payload, log:{},
    }),
  });
  validateResponse(req, out);
  assert.equal(out.execution.networkCalls, 1);
  assert.equal(out.execution.repairCalls, 0);
  return out;
};
const header = "原告：何某。被告：陆某。";

test("分句编号只定位指定动作，不把同句的另一笔借款、日期或角色补进纯模型", async () => {
  const text = header + "原告诉称，陆某向何某借款100元，陆某向何某借款200元。";
  const out = await run(text, ["relations","events"], ({caseClauses}) => {
    const id = Object.keys(caseClauses).find(k => caseClauses[k].includes("200元"));
    return { relations:[[id,"借款","陆某","何某"]],
      events:[[id,"借款",{subject:["陆某"],object:["何某"]}]] };
  }, "model");
  assert.equal(out.status,"success");
  for (const task of ["relations","events"]) {
    const rows = items(out,task);
    assert.equal(rows.length,1);
    assert.equal(rows[0].label,"原告主张·借款");
    assert.equal(rows[0].spans[0].start,text.lastIndexOf("陆某"));
    assert.ok(rows[0].itemText.endsWith("200元"));
  }
  assert.equal(items(out,"events")[0].roles.object.length,1);
});

test("分句中不存在的角色不跨句迁移；全部失配或编号越界时不交付空成功", async () => {
  const text = header + "原告诉称，陆某向何某借款120元。";
  for (const [id,subject,object] of [["C3","周某","何某"],["C99","陆某","何某"],["C3","何某","陆某"]]) {
    const out = await run(text, ["relations"], {relations:[[id,"借款",subject,object]]},"model");
    assert.equal(out.status,"failed");
    assert.equal(out.layers.relations.result,null);
  }
  const out = await run(text,["relations"],{relations:[["C3","借款","陆某","何某"],["C3","借款","周某","何某"]]},"model");
  assert.equal(out.execution.discardedClauseCandidates.relations,1);
  assert.equal(items(out,"relations").length,1);
});

test("重复人名的事实理由、法院确认及再出具借条分别保留，方向和金额原位",async () => {
  const text = header + "原告提出诉讼请求：归还本息。事实和理由：陆某先后向何某借款1,200元。" +
    "本院可以确认以下案件事实：2024年5月3日，陆某向何某出具《借条》一份；2024年6月1日，陆某再次向何某出具借条一张。";
  const out = await run(text,["relations","events"],{relations:[],events:[]});
  const loans = items(out,"events").filter(r=>r.label.endsWith("·借款") || r.label.endsWith("·出具借条"));
  assert.deepEqual(loans.map(r=>r.label),["原告主张·借款","法院认定·出具借条","法院认定·出具借条"]);
  assert.deepEqual(loans.map(r=>r.roles.time?.[0]?.itemText),[undefined,"2024年5月3日","2024年6月1日"]);
  assert.equal(loans[0].roles.object[1].itemText,"1,200元");
  assert.ok(loans.every(r=>r.roles.subject[0].itemText==="陆某" && r.roles.object[0].itemText==="何某"));
});

test("不会把假设、请求、否认或凭证名称直接变成已发生的借款",async () => {
  for (const row of ["如果陆某向何某借款200元，就签合同","要求陆某向何某借款200元","陆某否认向何某借款200元","陆某提交借款合同"]) {
    const out = await run(header+"原告诉称，"+row+"。",["relations"],{relations:[]});
    assert.ok(items(out,"relations").every(r=>r.label==="诉讼身份"));
  }
});

test("一笔款项有两个收款方时只生成一个事件，金额不按人拆分", async () => {
  const text = header + "被告：梁某。原告诉称，陆某因经营资金困难，向何某借款2,500元。" +
    "本院经审理认定事实如下：何某支付给陆某、梁某现金180元。";
  const out = await run(text, ["relations","events"],{relations:[],events:[]});
  assert.deepEqual(items(out,"relations").filter(x=>x.label!=="诉讼身份").map(x=>
    [x.label,x.subject.itemText,x.object.itemText]),[
    ["原告主张·借款","陆某","何某"],["法院认定·支付","何某","陆某"],["法院认定·支付","何某","梁某"],
  ]);
  const payments=items(out,"events").filter(x=>x.label==="法院认定·支付");
  assert.equal(payments.length,1);
  assert.deepEqual(payments[0].roles.object.map(o=>o.itemText),["陆某","梁某","180元"]);
});

test("事实与理由沿用明确说话人；法院转述的请求不构成实际借款",async()=>{
  const text=header+"被告辩称，事实与理由：陆某向何某借款100元。本院查明，原告要求，陆某向何某借款200元。";
  const out=await run(text,["relations","events"],{relations:[],events:[]});
  assert.deepEqual(items(out,"relations").filter(x=>x.label!=="诉讼身份").map(x=>x.label),["被告抗辩·借款"]);
  assert.deepEqual(items(out,"events").map(x=>x.label),["被告抗辩·借款"]);
});

test("相邻姓名编号与付款金额保持各自区间，不吞入金额前的编号",async()=>{
  const text="原告：何某3。被告：陆某2。原告诉称，陆某2向何某3借款700元。经审理查明，何某3通过转账转给被告陆某2700元。";
  const out=await run(text,["ner","events"],{ner:[],events:[]});
  const cash=items(out,"events").find(x=>x.label==="法院查明·转账").roles.object.at(-1);
  assert.equal(cash.itemText,"700元");
  assert.equal(cash.spans[0].start,text.lastIndexOf("700元"));
  assert.ok(items(out,"ner").some(x=>x.label==="MONEY" && x.spans[0].start===cash.spans[0].start));
  assert.ok(!items(out,"ner").some(x=>x.itemText==="2700元"));
});

test("缺少分隔符时只有同身份的独立谓词证据可以缩短姓名", async () => {
  const text = "原告：何某。被告林晓桐男，住北岸。被告陈胜男，住南岸。原告诉称，林晓桐向何某借款500元。" +
    "本院认定本案事实如下：被告林晓桐向原告借款。";
  const out = await run(text,["ner","relations"],{ner:[],relations:[]});
  const names=items(out,"ner").map(row=>row.itemText);
  assert.ok(names.includes("林晓桐") && names.includes("陈胜男"));
  assert.ok(!names.includes("林晓桐男") && !names.includes("陈胜"));
});

test("按句打包的改类数组不得把错句、错类或编号越界当成有效实体",()=>{
  const text="晴。雨。风雪。";
  const hints=[..."晴雨风雪"].map((w,i)=>({row:[w,"PERSON",Math.min(i,2),0],occurrence:0}));
  const parse=rows=>groundEntities(rows,text,sourceSentences(text),hints);
  const valid=[[0,[0,"PERSON"]],[2,[2,"PERSON"],[3,"PERSON"]]];
  assert.deepEqual(parse(valid).raw.map(x=>x.itemText),["晴","风","雪"]);
  for (const pair of [[1,"PERSON"],[2,"TIME"],[99,"PERSON"]])
    assert.ok(parse([valid[0],[2,pair,[3,"PERSON"]]]).error);
});

test("编号回显必须有顺序证据，不可凭姓名相同把角色移到另一处",()=>{
  const text="陆某见何某和梁某后陆某离开。何某见梁某。";
  const hints=["陆某","何某","梁某","何某","梁某"].map((word,id)=>({
    row:[word,"PERSON",id<3?0:1,0],occurrence:0,
  }));
  const rows=hints.map(({row:[word,label,i]},id)=>[id,word,label,i,[1,2,2,0,1][id]]);
  const parse=values=>groundEntities(values,text,sourceSentences(text),hints);
  assert.ok(parse(rows).error); // 首个编号不可能是该句第二个候选
  const more=[{row:["周一","TIME",0,0],occurrence:0},...hints];
  const ordered=[[0,"周一","TIME",0,0],...rows.map(([id,w,l,i,n])=>[id+1,w,l,i,n])];
  const ok=groundEntities(ordered,"周一"+text,sourceSentences("周一"+text),more);
  assert.equal(ok.error,undefined);
  assert.equal(ok.raw[1].occurrence,0);
  ordered[2][1]="钱某";
  assert.ok(groundEntities(ordered,"周一"+text,sourceSentences("周一"+text),more).error);
});

test("实体编号按句打包，仍要求编号单调、同句，拒绝错句或越界",()=>{
  const text="春夏秋冬雪。东南。";
  const hints=[..."春夏秋冬雪东南"].map((w,i)=>({row:[w,"PERSON",i<5?0:1,0],occurrence:0}));
  const parse=rows=>groundEntities(rows,text,sourceSentences(text),hints);
  assert.equal(parse([[0,1,2,3,4],[5,6]]).raw.length,7);
  assert.ok(parse([[0,1,2,3,5],[4,6]]).error);
  assert.ok(parse([[0,1,2,3,4],[5,99]]).error);
  assert.equal(parse([[[ "春","PERSON",0,0],["夏","PERSON",0,0],2]]).raw.length,3);
});

test("跨句同词块序号需要前句已采纳的同词证据，不能替换有效的同句另一处",()=>{
  const text="春雪。秋雪。";
  const hints=[{row:["雪","PERSON",0,0],occurrence:0},{row:["秋","PERSON",1,0],occurrence:0},
    {row:["雪","PERSON",1,0],occurrence:1}];
  const parse=rows=>groundEntities(rows,text,sourceSentences(text),hints);
  const list=[[0,"PERSON",0,0],[1,"PERSON",1,0],[2,"PERSON",1,1]];
  assert.deepEqual(parse(list).raw.map(r=>r.occurrence),[0,0,1]);
  assert.equal(parse(list.slice(1)).error,"conflictingEntityReference");
  assert.equal(parse([[0,"PERSON",1,0]]).error,"conflictingEntityReference");
});

test("整句序号仅在顺序完整且位置可证时纠正，不推断孤立越界序号",()=>{
  const text="小云和小松看见小云。";
  const rows=[["小云","PERSON",0,0],["小松","PERSON",0,1],["小云","PERSON",0,2]];
  assert.deepEqual(groundEntities(rows,text,sourceSentences(text)).raw.map(r=>r.occurrence),[0,0,1]);
  assert.equal(groundEntities(rows.slice(2),text,sourceSentences(text)).error,"invalidOccurrence");
});

test("五列编号回显只接受同处的匿名编号与完整分组金额",()=>{
  const text="陆某2收到12,300元。";
  const hints=[{row:["陆某","PERSON",0,0]},{row:["300元","MONEY",0,0]}];
  const parse=rows=>groundEntities(rows,text,sourceSentences(text),hints);
  const ok=parse([[0,"陆某2","PERSON",0,0],[1,"12,300元","MONEY",0,0]]);
  assert.deepEqual(ok.raw.map(r=>r.itemText),["陆某2","12,300元"]);
  assert.ok(parse([[0,"陆某3","PERSON",0,0]]).error);
  assert.ok(parse([[1,"11,300元","MONEY",0,0]]).error);
});

test("五列行号需要跨句独立锚点，按词面出现次序复核而非套用同号词",()=>{
  const text="林某到访。江某签字。林某在南京。";
  const hints=[["林某","PERSON",0,0],["到访","OTHER",0,0],["江某","PERSON",1,0],
    ["签字","OTHER",1,0],["林某","PERSON",2,0],["南京","LOCATION",2,0]].map(row=>({row}));
  const rows=[[0,"林某","PERSON",0,0],[1,"江某","PERSON",1,0],[2,"林某","PERSON",2,1],[3,"南京","LOCATION",2,0]];
  const parse=r=>groundEntities(r,text,sourceSentences(text),hints);
  const ok=parse(rows);
  assert.equal(ok.error,undefined);
  assert.deepEqual(ok.raw.map(r=>r.occurrence),[0,0,1,0]);
  for(const [i,j,value] of [[1,0,11],[1,1,"陈某"],[2,3,1],[2,4,3],[3,2,"PERSON"]]){
    const wrong=structuredClone(rows);
    wrong[i][j]=value;
    assert.ok(parse(wrong).error);
  }
});

test("同句地点重复填零要求全部编号、明确夹点以及原文顺序",()=>{
  const text="😀江南到南京再回江南。";
  const hints=[["江南","LOCATION",0,0],["南京","LOCATION",0,0],["江南","LOCATION",0,1]].map(row=>({row}));
  const parse=r=>groundEntities(r,text,sourceSentences(text),hints);
  const rows=[0,1,2].map(id=>[id,"LOCATION",0,0]);
  assert.deepEqual(parse(rows).raw.map(r=>r.occurrence),[0,0,1]);
  for(const r of [[rows[2]], [rows[0],rows[2]], [rows[1],rows[2]], [...rows].reverse()])
    assert.ok(parse(r).error);
});

test("句号列在首位或分句嵌套时只接受整组精确词面和句内位置",()=>{
  const text="南京。杭州与杭州。";
  const parse=r=>groundEntities(r,text,sourceSentences(text));
  const rows=[[0,"南京","LOCATION",0],[1,"杭州","LOCATION",1]];
  const nested=[[["南京","LOCATION",0,0]],[["杭州","LOCATION",1,1]]];
  for(const r of [rows,nested]) assert.deepEqual(parse(r).raw.map(x=>x.occurrence),[0,1]);
  for(const r of [[rows[0],[0,"杭州","LOCATION",0]], [rows[0],[1,"杭州","LOCATION",2]],
    [...nested].reverse(),[nested[0],[...nested[1],...nested[0]]]]) assert.ok(parse(r).error);
});

test("分类层单独执行仍区分催收记录、真实负面情绪和直接请求，括号仅折叠宽度",async()=>{
  const text="本院记录原告催讨欠款（两次）。原告催收后十分失望。故原告起诉，请求依法判决。";
  const out=await run(text,["sentiment","intent"],{
    sentiment:[["本院记录原告催讨欠款(两次)。","NEGATIVE",0],["原告催收后十分失望。","NEGATIVE",0],["故原告起诉，请求依法判决。","NEUTRAL",0]],
    intentLabels:["INFORM","INFORM","INFORM"],
  });
  assert.deepEqual(items(out,"sentiment").map(r=>r.label),["NEUTRAL","NEGATIVE","NEUTRAL"]);
  assert.equal(items(out,"sentiment")[0].itemText,"本院记录原告催讨欠款（两次）。");
  assert.deepEqual(items(out,"intent").map(r=>r.label),["INFORM","INFORM","REQUEST"]);
});
