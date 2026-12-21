import assert from "node:assert/strict";
import test from "node:test";
import {annotate} from "./agent.js";
import {convertItems, validateResponse, positions} from "./contract.js";
import {mergeLocalDateClocks} from "./localDateClock.js";

const labels = (items)=>items.map(x=>[x.itemText,x.label,x.spans[0].start]);
async function run(text, rows=[]){
  const request={requestId:"local-date-clock",revisionId:"1",mode:"local",text,tasks:["ner"]};
  const out=await annotate(request,null,{mode:"local",localNlp:{engine:"hanlp-portable-1.8.6",rows}});
  validateResponse(request,out);
  assert.equal(out.execution.networkCalls,0);
  assert.equal(out.layers.ner.status,"success");
  return out.layers.ner.result.items;
}

test("full date and wall clock merge in original coordinates, including repeat occurrences",async()=>{
  const text="🛠️检修安排在2031年7月9日 08:35启动。\r\n检修安排在2031年7月9日 08:35启动。";
  const word="2031年7月9日 08:35";
  assert.deepEqual(labels(await run(text)),positions(text,word).map(i=>[word,"TIME",i]));
});

test("local explicit Chinese day-part minutes merge, while separated clauses and bare dates remain independent",async()=>{
  const text="培训于2032年3月19日下午五点半签到。活动在2033年9月16日举行，预计晚上七点离场。排期为3月11日。";
  const wants=["2032年3月19日下午五点半","2033年9月16日","晚上七点","3月11日"];
  assert.deepEqual(labels(await run(text)),wants.map(word=>[word,"TIME",positions(text,word)[0]]));
});

test("do not merge entries before a newline, ranges, numeric identifiers, or impossible clock",()=>{
  const cases=[
    ["原档为2027年4月1日\n11:30 待核对。","2027年4月1日"],
    ["排期为2027年4月1日 07:15—09:20。","2027年4月1日"],
    ["工单号为2027年4月1日 13:42。","2027年4月1日"],
    ["活动预告为2027年4月1日 07:61。","2027年4月1日"],
    ["报名时间是2027年4月1日 上午15:06。","2027年4月1日"],
    ["农业台记为农历2027年4月1日 10:10。","2027年4月1日"],
  ];
  for (const [text,itemText] of cases) {
    const items=convertItems("ner",[{itemText,label:"TIME"}],text);
    assert.deepEqual(mergeLocalDateClocks(text,items),items,text);
  }
});

test("typed conflicts and ungrounded date starts never get swallowed",()=>{
  const text="🧩时间为2035年7月16日 08:40。";
  const [date,other]=convertItems("ner",[{itemText:"2035年7月16日",label:"TIME"},{itemText:"08:40",label:"ORGANIZATION"}],text);
  assert.deepEqual(mergeLocalDateClocks(text,[date,other]),[date,other]);
  assert.deepEqual(mergeLocalDateClocks(text,[other]),[other]);
  const [time]=convertItems("ner",[{itemText:"08:40",label:"TIME"}],text);
  assert.deepEqual(mergeLocalDateClocks(text,[time]),[time]);
});
