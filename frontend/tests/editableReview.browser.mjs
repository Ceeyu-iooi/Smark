// Browser acceptance: synthetic API, no external calls or real documents.
// Build first and provide Playwright/CHROMIUM_BINARY.
import {manual} from "../../agent/agent.js";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
const {chromium}=createRequire(import.meta.url)("playwright");
const text="🌱喜欢这里。今天怎么了？🌱喜欢这里。", title="逐句可编辑合成样例";
const starts=[0,6,12], words=["🌱喜欢这里。","今天怎么了？","🌱喜欢这里。"];
const item=(i,label)=>({itemId:String(i),itemText:words[i],label,spans:[{start:starts[i],end:starts[i]+6,surfaceText:words[i]}]});
const issue=(i,reason="missingSentence")=>({start:starts[i],end:starts[i]+6,reason});
const origin="http://127.0.0.1:18774";
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_BINARY||undefined});
try {
 const legacyOnly=process.env.LEGACY_SPEECH_ONLY==="1";
 for(const mode of legacyOnly?["local","hybrid"]:["local","hybrid","model"]){
  const doc={id:"a6666666-6666-4666-a666-666666666666",title,rowVersion:1,currentRevisionId:"r1",currentSnapshotId:null,snapshot:null,source:{kind:"manual"},
    revision:{id:"r1",revisionNumber:1,textBody:text,textHash:createHash("sha256").update(text).digest("hex")}};
  const jobId="job-"+mode, tasks=["intent","sentiment","relations","semantic","ner"], writes=[], errors=[];
  const fail={status:"failed",result:null,error:{code:"localNoEvidence"}};
  const job={id:jobId,documentId:doc.id,revisionId:"r1",title,state:"partialFailure",createdAt:"2026-01-02T00:00:00Z",
    request:{requestId:jobId,revisionId:"r1",text,tasks,mode},response:{
    requestId:jobId,revisionId:"r1",textHash:doc.revision.textHash,textLength:Array.from(text).length,effectiveTasks:tasks,
    execution:{mode,networkCalls:mode==="local"?0:1},layers:{ner:{status:"success",result:{items:[]}},intent:fail,sentiment:fail,relations:fail,semantic:fail}}};
  if(mode!=="model")job.response.editableDraft={revisionId:"r1",textHash:doc.revision.textHash,tasks:{
    sentiment:{source:mode,items:[item(0,"POSITIVE"),item(2,"POSITIVE")],issues:[issue(1)]},
    intent:{source:mode,items:[item(0,"INFORM"),item(2,"INFORM")],issues:[issue(1,"conflictingLabels"),issue(2,"unverifiedCandidate")]},
    relations:{source:"manual",items:[],issues:starts.map((_,i)=>issue(i,"unresolvedLayer"))},
    semantic:{source:"manual",items:[],issues:[issue(1,"unresolvedLayer")]}}};
  if(legacyOnly){
    if(mode==="local"){
      job.state="failed";
      delete job.response.layers.ner;tasks.splice(tasks.indexOf("ner"),1);
    }
    delete job.response.editableDraft;
    delete job.response.layers.relations;delete job.response.layers.semantic;
    tasks.splice(tasks.indexOf("relations"),1);tasks.splice(tasks.indexOf("semantic"),1);
    job.response.partialSpeechReview={revisionId:"r1",textHash:doc.revision.textHash,tasks:Object.fromEntries(["intent","sentiment"].map(task=>[task,{source:mode,
      items:[item(0,task==="intent"?"INFORM":"POSITIVE"),item(2,task==="intent"?"INFORM":"POSITIVE")],missing:[{start:6,end:12}]}]))};
  }
  if(!legacyOnly){
    tasks.splice(0,tasks.length,...["segmentation","keywords","pos","ner","paragraphs","relations","events","sentiment","intent","semantic","errors"]);
    job.state=job.response.status="success";
    delete job.response.editableDraft;
    const tokens=Array.from(text,(c,i)=>({itemId:"t"+i,itemText:c,spans:[{start:i,end:i+1,surfaceText:c}]}));
    const rows={segmentation:tokens,pos:tokens.map((t,i)=>({...t,itemId:"p"+i,label:"NOUN"})),
      paragraphs:[{itemId:"p",itemText:text,spans:[{start:0,end:Array.from(text).length,surfaceText:text}]}],
      sentiment:[item(0,"POSITIVE"),item(2,"POSITIVE")],intent:[item(0,"INFORM"),item(2,"INFORM")]};
    job.response.layers=Object.fromEntries(tasks.map(task=>[task,{status:"success",result:{resultId:task,producerKind:"automatic",items:rows[task]||[]}}]));
  }
  const page=await browser.newPage({viewport:mode==="local"?{width:1440,height:960}:{width:430,height:855},reducedMotion:"reduce"});
  page.setDefaultTimeout(7000);page.on("pageerror",e=>errors.push(String(e)));
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url()),path=url.pathname;
    if(url.origin!==origin)return route.abort();
    if(path==="/" || path.startsWith("/assets/") || path.startsWith("/avatars/") || path.startsWith("/reference/"))
      return route.fulfill({path:fileURLToPath(new URL("../dist"+(path==="/"?"/index.html":path),import.meta.url))});
    if(route.request().method()!=="GET"){
      const body=route.request().postDataJSON();writes.push({path,body});
      if(!path.endsWith("/snapshots"))return route.fulfill({status:400,json:{error:{message:"unexpected write"}}});
      const id="snapshot-"+writes.length;
      const layers=body.candidateId ? job.response.layers : manual({text,revisionId:"r1",layers:body.layers}).layers;
      doc.snapshot={id,documentId:doc.id,revisionId:"r1",revision:doc.revision,createdAt:"2026-01-03T00:00:00Z",producerKind:"manual",jobId:body.candidateJobId||jobId,layers,reviewState:body.reviewState};
      doc.currentSnapshotId=id;doc.rowVersion++;
      return route.fulfill({json:doc});
    }
    const statistics={documentCount:1,savedCount:doc.snapshot?1:0,itemCounts:{},entityLabels:{}};
    const data={"/auth/me":{id:"demo",username:"demo",role:"member",authEnabled:true,seenEditions:["0.1.3.1-12"]},
      "/workspace":{documents:[doc],jobs:[job],statistics,meta:{}},"/jobs":[job],["/jobs/"+jobId]:job,
      "/meta":{},"/models":{providers:[]},"/statistics":statistics,"/documents":{rows:[doc],total:1,page:1,size:16},
      ["/documents/"+doc.id]:doc,["/documents/"+doc.id+"/revisions"]:{revisions:[doc.revision],snapshots:doc.snapshot?[doc.snapshot]:[]}};
    const payload=data[path.replace(/^\/api\/v1/,"")];return payload?route.fulfill({json:payload}):route.fulfill({status:404,json:{}});
  });
  await page.addInitScript(id=>history.replaceState({workspace:{id,viewer:"demo"}},""),doc.id);
  await page.goto(origin);await page.getByRole("heading",{name:title,exact:true}).waitFor();
  const rail=task=>page.locator("#rail-right-"+task);
  const activate=async task=>{
    const heading=page.locator("#rail-right-"+task+"-heading");
    if(await heading.getAttribute("aria-expanded")!=="true")await heading.click();
  };

  async function compact(){
    assert.deepEqual(await page.locator(".rail-right .extraction-card-heading strong").allTextContents(),
      ["命名实体","词性","情感","意图","错误"]);
    assert.equal(await page.locator(".uncertain-review-mark").count(),0);
    assert.doesNotMatch(await page.locator("body").innerText(),/待复核|处待核|保存现有标注和待核对记录|标注此处|确认无误/);
  }
  await compact();
  assert.equal(writes.length,0);
  await activate("sentiment");
  const panel=rail("sentiment");
  if (!legacyOnly) {
    assert.equal(await page.locator("#rail-right-sentiment-heading .extraction-count").innerText(),"2");
    assert.equal(await page.locator(".save-context input[type=checkbox]").count(),0);
    await Promise.all([page.waitForResponse(r=>r.url().endsWith("/snapshots")),page.locator(".save-primary").click()]);
    assert.equal(writes[0].body.candidateId,jobId);
    assert.equal(Object.keys(doc.snapshot.layers).length,11);
    await page.reload();await page.getByRole("heading",{name:title,exact:true}).waitFor();
    await compact();
    await activate("sentiment");
  }
  await panel.getByRole("button",{name:"人工编辑本层"}).click();
  const editor=panel.locator(".layer-review-editor");
  await editor.getByRole("button",{name:"新增标注",exact:true}).click();
  await editor.getByLabel("原文起点").fill("6");
  await editor.getByLabel("原文终点").fill("12");
  await editor.getByRole("combobox",{name:"标注类别"}).selectOption("NEUTRAL");
  await editor.getByRole("button",{name:"应用修改",exact:true}).click();
  const partial=page.locator(".save-context input[type=checkbox]");
  if(await partial.count())await partial.first().check();
  await Promise.all([page.waitForResponse(r=>r.url().endsWith("/snapshots")),page.locator(".save-primary").click()]);
  const body=writes.at(-1).body;
  assert.equal(body.reviewState,undefined);
  assert.equal(body.directSave,true);
  if(!legacyOnly)assert.equal(Object.keys(body.layers).length,11);
  assert.deepEqual(body.layers.sentiment.map(r=>r.label),["POSITIVE","NEUTRAL","POSITIVE"]);
  await page.reload();await page.getByRole("heading",{name:title,exact:true}).waitFor();
  await compact();
  assert.equal(await page.locator("#rail-right-sentiment-heading .extraction-count").innerText(),"3");
  assert.deepEqual(errors,[]);
  console.log(mode+": compact sidebar, direct save and manual changes persisted");
  await page.close();
 }
}finally{await browser.close();}
