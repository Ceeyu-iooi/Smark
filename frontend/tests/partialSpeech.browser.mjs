// Optional isolated full-browser contract check: build frontend first; supply
// Playwright and CHROMIUM_BINARY. All data and endpoints are synthetic.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
const {chromium}=createRequire(import.meta.url)("playwright");
const text="🌱喜欢这里。今天怎么了？🌱喜欢这里。", title="逐句核对合成样例";
const doc={id:"a6666666-6666-4666-a666-666666666666",title,rowVersion:1,currentRevisionId:"r1",currentSnapshotId:null,snapshot:null,source:{kind:"manual"},
 revision:{id:"r1",revisionNumber:1,textBody:text,textHash:createHash("sha256").update(text).digest("hex")}};
const starts=[0,6,12], words=["🌱喜欢这里。","今天怎么了？","🌱喜欢这里。"];
function item(i,label) {return {itemId:String(i+1),itemText:words[i],label,spans:[{start:starts[i],end:starts[i]+6,surfaceText:words[i]}]};}
const origin="http://127.0.0.1:18773";
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_BINARY||undefined});
try {
 for(const mode of ["local","hybrid"]) {
  const jobId="j-"+mode, tasks=["intent","sentiment","ner"], writes=[], errors=[];
  const job={id:jobId,documentId:doc.id,revisionId:"r1",title,state:"partialFailure",createdAt:"2026-01-02T00:00:00Z",
    request:{requestId:jobId,revisionId:"r1",text,tasks,mode},response:{
    requestId:jobId,revisionId:"r1",textHash:doc.revision.textHash,textLength:Array.from(text).length,effectiveTasks:tasks,
    execution:{mode,networkCalls:mode==="local"?0:1},layers:{
      ner:{status:"success",result:{items:[]}},intent:{status:"failed",result:null,error:{code:"localNoEvidence"}},
      sentiment:{status:"failed",result:null,error:{code:"localNoEvidence"}}},
    partialSpeechReview:{revisionId:"r1",textHash:doc.revision.textHash,tasks:Object.fromEntries(["intent","sentiment"].map((k,i)=>[k,{
       source:mode==="local"?"local":"hybrid",items:[item(0,i?"POSITIVE":"INFORM"),item(2,i?"POSITIVE":"INFORM")],missing:[{start:6,end:12}]}]))}}};
  if(mode==="local") {
    job.state="failed"; delete job.response.layers.ner; tasks.pop(); // an all-failed summary still restores its review
  }
  const page=await browser.newPage({viewport:mode==="local"?{width:1440,height:960}:{width:430,height:855},reducedMotion:"reduce"});
  page.setDefaultTimeout(7000);page.on("pageerror",e=>errors.push(String(e)));
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url()),path=url.pathname;
    if(url.origin!==origin)return route.abort();
    if(path==="/" || path.startsWith("/assets/") || path.startsWith("/avatars/") || path.startsWith("/reference/"))
      return route.fulfill({path:fileURLToPath(new URL("../dist"+(path==="/"?"/index.html":path),import.meta.url))});
    if(route.request().method()!=="GET"){
      writes.push({path,body:route.request().postDataJSON()});
      return route.fulfill({status:409,json:{error:{message:"只记录合成草稿，不实际写入。"}}});
    }
    const statistics={documentCount:1,savedCount:0,itemCounts:{},entityLabels:{}};
    const data={
      "/auth/me":{id:"demo",username:"demo",role:"member",authEnabled:true,seenEditions:["0.1.3.1-11"]},
      "/workspace":{documents:[doc],jobs:[job],statistics,meta:{}}, "/jobs":[job], ["/jobs/"+jobId]:job,
      "/meta":{}, "/models":{providers:[]}, "/statistics":statistics,
      "/documents":{rows:[doc],total:1,page:1,size:16},["/documents/"+doc.id]:doc,
      ["/documents/"+doc.id+"/revisions"]:{revisions:[doc.revision],snapshots:[]},
    };
    const payload=data[path.replace(/^\/api\/v1/,"")];return payload?route.fulfill({json:payload}):route.fulfill({status:404,json:{}});
  });
  await page.addInitScript(id=>history.replaceState({workspace:{id,viewer:"demo"}},""),doc.id);
  await page.goto(origin);await page.getByRole("heading",{name:title,exact:true}).waitFor();
  await page.getByRole("button",{name:"查看标注失败",exact:true}).click();
  await page.getByText("部分候选待核对",{exact:true}).waitFor();
  await page.keyboard.press("Escape");
  for(const task of ["sentiment","intent"]){
    await page.locator("#rail-right-"+task+"-heading").click();
    const card=page.locator("#rail-right-"+task),review=card.locator(".speech-review");
    await review.waitFor();assert.match(await review.innerText(),/2\/3 句有候选，1 句待补标/);
    const marks=page.locator(".annotation-canvas .speech-review-mark");
    await marks.first().waitFor();assert.deepEqual(await marks.evaluateAll(els=>els.map(e=>Number(e.dataset.start))),[0,12]);
    await marks.last().click();await page.locator(".mention-tip").getByText("候选·待核对",{exact:true}).waitFor();
    assert.equal(await page.locator(".mention-tip button").count(),0,"review-only marks cannot change a label or auto-start editing");
    await page.keyboard.press("Escape");
    await review.getByRole("button",{name:/第 3 句/}).click();
    await page.locator(".annotation-canvas [data-start='12']").waitFor();
    assert.equal(writes.length,0);
    await review.getByRole("button",{name:"带入人工草稿"}).click();
    await review.getByText("人工草稿·待核对",{exact:true}).waitFor();assert.equal(await marks.count(),0);
    await page.locator(".save-primary").click();
    await page.getByRole("status").filter({hasText:"还有 1 句待补标"}).first().waitFor();
    assert.equal(writes.length,0,"partial import or save attempt wrote data before gap filled");
    await review.getByRole("combobox",{name:"第 2 句补标"}).selectOption(task==="intent"?"QUESTION":"NEUTRAL");
    await review.getByText(/3\/3 句有标签，0 句待补标/).waitFor();
  }
  await page.locator(".save-context input").first().check();
  await Promise.all([page.waitForResponse(r=>r.url().endsWith("/snapshots")),page.locator(".save-primary").click()]);
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0].body.layers.ner,mode==="local"?undefined:[]);
  assert.deepEqual(writes[0].body.layers.sentiment.map(x=>x.label),["POSITIVE","POSITIVE","NEUTRAL"]);
  assert.deepEqual(writes[0].body.layers.intent.map(x=>x.occurrence),[0,1,0]);
  assert.equal(writes[0].body.candidateId,undefined);
  assert.deepEqual(errors,[]);console.log(mode+": verified partial display, repeated source location, import, missing-sentence save guard, explicit manual fill and one manual write.");
  await page.close();
 }
} finally {await browser.close();}
