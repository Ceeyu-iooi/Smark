// Browser acceptance: synthetic API, no external calls or real documents.
// Build first and provide Playwright/CHROMIUM_BINARY.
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
      const chars=Array.from(text);
      const layers=Object.fromEntries(Object.entries(body.layers).map(([task,rows])=>[task,{status:"success",result:{resultId:id+task,items:rows.map((r,index)=>{
        const matches=Array.from(text.matchAll(new RegExp(r.itemText.replace(/[.*+?^$(){}|[\]\\]/g,"\\$&"),"gu")),m=>Array.from(text.slice(0,m.index)).length);
        const start=matches[r.occurrence||0];return {...r,itemId:task+index,spans:[{start,end:start+Array.from(r.itemText).length,surfaceText:r.itemText}]};
      })}}]));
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
  const marks=page.locator(".annotation-canvas .uncertain-review-mark");
  const save=async()=>{
    await page.locator(".save-context input[type=checkbox]").first().check();
    await Promise.all([page.waitForResponse(r=>r.url().endsWith("/snapshots")),page.locator(".save-primary").click()]);
  };
  if(mode==="model"){
    await activate("semantic");
    await rail("semantic").getByRole("button",{name:"人工编辑本层"}).click();
    await rail("semantic").getByRole("button",{name:"新增标注",exact:true}).click();
    await rail("semantic").getByRole("spinbutton",{name:"原文起点"}).fill("0");
    await rail("semantic").getByRole("spinbutton",{name:"原文终点"}).fill("6");
    await rail("semantic").getByRole("combobox",{name:"标注类别"}).selectOption("TOPIC");
    await rail("semantic").getByRole("button",{name:"应用修改",exact:true}).click();
    await save();assert.equal(writes.length,1);assert.equal(writes[0].body.layers.semantic[0].label,"TOPIC");
  }else{
    await activate("sentiment");
    const editor=rail("sentiment").locator(".layer-review-editor");
    await editor.getByText("生成完成 · 待复核",{exact:true}).waitFor();
    assert.equal(await editor.getByRole("button",{name:"带入人工草稿"}).count(),0);
    await marks.first().waitFor();assert.deepEqual(await marks.evaluateAll(els=>els.map(e=>Number(e.dataset.start))),[6]);
    const category=editor.getByRole("combobox",{name:"标注类别"});
    const checkForm=async()=>{
      await category.waitFor();
      await page.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="标注类别");
      assert.equal(await editor.getByLabel("原文起点").inputValue(),"6");
      assert.equal(await editor.getByLabel("原文终点").inputValue(),"12");
      assert.ok(await category.evaluate(el=>el.getBoundingClientRect().top>=0 && el.getBoundingClientRect().bottom<=innerHeight));
    };
    await editor.getByRole("button",{name:"标注此处"}).first().click();
    await checkForm();
    await editor.getByText("取消",{exact:true}).click();
    if(mode==="local"){
      await page.locator('button[aria-label="新增标注"]').click();
      await marks.first().scrollIntoViewIfNeeded();
      const box=await marks.first().boundingBox();
      await page.mouse.move(box.x+box.width*.67,box.y+box.height/2);
      await page.mouse.down();
      await page.mouse.move(box.x+box.width*.42,box.y+box.height/2,{steps:6});
      await page.mouse.up();
      await checkForm();
      await editor.getByText("取消",{exact:true}).click();
    }
    await marks.first().click();
    await editor.getByRole("combobox",{name:"标注类别"}).selectOption("NEUTRAL");
    await editor.getByRole("button",{name:"应用修改",exact:true}).click();
    await editor.getByText("已人工核对",{exact:true}).waitFor();assert.equal(await marks.count(),0);
    await activate("intent");
    await marks.first().waitFor();assert.deepEqual(await marks.evaluateAll(els=>els.map(e=>Number(e.dataset.start))),legacyOnly?[6]:[6,12]);
    const intent=rail("intent").locator(".layer-review-editor");
    if(!legacyOnly)await intent.getByRole("button",{name:"确认无误",exact:true}).last().click();
    assert.deepEqual(await marks.evaluateAll(els=>els.map(e=>Number(e.dataset.start))),[6]);
    assert.equal(writes.length,0);
    // Save with remaining unknowns and empty relation/semantic layers.
    await save();assert.equal(writes.length,1);
    const body=writes[0].body;
    assert.equal(body.layers.sentiment.length,3);assert.equal(body.layers.intent.length,2);assert.deepEqual(body.layers.ner,legacyOnly&&mode==="local"?undefined:[]);
    assert.equal(body.layers.relations,undefined);assert.equal(body.layers.semantic,undefined);
    assert.equal(body.reviewState.tasks.sentiment.issues[0].reviewed,true);
    assert.deepEqual(body.reviewState.tasks.intent.issues.map(i=>i.reviewed),legacyOnly?[false]:[false,true]);
    await page.reload();await page.getByRole("heading",{name:title,exact:true}).waitFor();
    await activate("intent");
    await marks.first().waitFor();assert.deepEqual(await marks.evaluateAll(els=>els.map(e=>Number(e.dataset.start))),[6]);
    await activate("sentiment");await editor.getByText("已人工核对",{exact:true}).waitFor();assert.equal(await marks.count(),0);
    assert.match(await page.locator("#rail-right-sentiment-heading").innerText(),/已核对/);
    assert.doesNotMatch(await page.locator("body").innerText(),/0\s*处待(核|复核)/);
    await editor.getByText("恢复待核对",{exact:true}).first().click();
    await marks.first().waitFor();
    await editor.getByText("确认无误",{exact:true}).first().click();
    assert.equal(await marks.count(),0);
    if(!legacyOnly){
      await activate("relations");
      await rail("relations").getByRole("button",{name:"标注此处",exact:true}).first().click();
      await rail("relations").getByRole("button",{name:"应用修改",exact:true}).waitFor();
    }
    assert.equal(writes.length,1);
    // Confirming without adding a label must also survive a second save.
    await activate("intent");
    await intent.getByText("确认无误",{exact:true}).first().click();
    await save();
    assert.equal(writes[1].body.layers.intent.length,2);
    assert.ok(writes[1].body.reviewState.tasks.intent.issues.every(i=>i.reviewed));
    await page.reload();
    await page.getByRole("heading",{name:title,exact:true}).waitFor();
    for(const task of ["sentiment","intent"]){
      await activate(task);
      assert.match(await page.locator("#rail-right-"+task+"-heading").innerText(),/已核对/);
      assert.doesNotMatch(await rail(task).innerText(),/0\s*处待(核|复核)/);
      assert.equal(await marks.count(),0);
    }
  }
  assert.deepEqual(errors,[]);
  console.log(mode+": executable editable-review workflow passed; saved/reloaded issues and direct manual editing verified.");
  await page.close();
 }
}finally{await browser.close();}
