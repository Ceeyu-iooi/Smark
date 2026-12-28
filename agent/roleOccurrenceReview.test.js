import test from "node:test";
import assert from "node:assert/strict";
import {annotate} from "./agent.js";
import {validateResponse,positions} from "./contract.js";
import {draftRoleOccurrenceOptions,reviewLocation} from "../frontend/src/annotationPresentation.js";
const cfg={id:"fixture",apiKey:"not-real",model:"fixture",baseUrl:"https://example.org/v1",timeoutSeconds:10};
const ref=(itemText,n)=>({itemText,occurrences:[n]});
const tasks=["relations","events","keywords","paragraphs"];
async function run(text,citation,label,sub,obj,{occurrence=0,mode="model",flag="1"}={}){
 const previous=[process.env.SEMANOTE_ROLE_POSITION_CHECK,process.env.SEMANOTE_ROLE_POSITION_REVIEW];
 process.env.SEMANOTE_ROLE_POSITION_CHECK="1";process.env.SEMANOTE_ROLE_POSITION_REVIEW=flag;
 const req={requestId:"synthetic-fixture",revisionId:"test-roles",text,tasks,mode},raw={itemText:citation,label,occurrence};
 const payload={relations:[{...raw,subject:sub,object:obj}],events:[{...raw,roles:{subject:[sub],object:[obj]}}],
  keywords:[Array.from(text).find(c=>/\p{Script=Han}/u.test(c))]};
 try{
  const out=await annotate(req,cfg,{mode,useCache:false,autoRepair:false,localNlp:{engine:"hanlp-portable-1.8.6"},
   providerCall:async()=>({payload,log:{}})});
  validateResponse(req,out);return {out,req};
 }finally{
  for(const [i,k]of ["SEMANOTE_ROLE_POSITION_CHECK","SEMANOTE_ROLE_POSITION_REVIEW"].entries()){
   if(previous[i]===undefined)delete process.env[k];else process.env[k]=previous[i];
  }
 }
}
const row=(out,task="relations")=>out.roleOccurrenceReview.tasks[task][0];
const reason=(r,why)=>{for(const k of ["relations","events"]){assert.equal(r.out.layers[k].error?.code,why);assert.equal(r.out.layers[k].result,null);}};
const vis=(out,k)=>out.layers[k].result?.items.map(x=>({itemText:x.itemText,spans:x.spans}));
test("exact source options neither choose an ambiguous actor nor touch successful layers",async()=>{
 const a="岚茗社",b="熙林阁",s="🧶"+a+"备稿，"+a+"随后与"+b+"沟通。";
 const r=await run(s,s,"联络",a,b,{mode:"hybrid"});reason(r,"ambiguousRole");
 const [x,y]=row(r.out).roles;assert.equal(x.kind,"multipleInCitation");assert.equal(y.kind,"uniqueInCitation");
 assert.deepEqual(x.options.map(o=>o.start),positions(s,a));assert.deepEqual(y.options.map(o=>o.start),positions(s,b));assert.deepEqual(x.selectedStarts,[]);assert.deepEqual(y.selectedStarts,[]);
 const off=await run(s,s,"联络",a,b,{mode:"hybrid",flag:"0"});reason(off,"ambiguousRole");assert.equal(off.out.roleOccurrenceReview,undefined);
 for(const k of ["keywords","paragraphs"])assert.deepEqual(vis(r.out,k),vis(off.out,k));
});
test("explicit rejection describes exact model selections, never suppresses valid cross-sentence reference",async()=>{
 const a="浅竹社",b="锦陶馆",c=a+"赠送"+b+"，"+a+"赠送"+b+"。";
 const r=await run(c,c,"赠送",ref(a,0),ref(b,1));reason(r,"conflictingSentenceAction");
 assert.deepEqual(row(r.out).roles.map(x=>x.kind),["modelSelected","modelSelected"]);assert.deepEqual(row(r.out).roles.map(x=>x.selectedStarts),[[positions(c,a)[0]],[positions(c,b)[1]]]);
 const invalid=await run(c,c,"赠送",ref(a,99),ref(b,0));reason(invalid,"invalidRoleOccurrence");
 assert.equal(row(invalid.out).roles[0].kind,"invalidExplicit");assert.deepEqual(row(invalid.out).roles[0].selectedStarts,[]);
 const quote="她后来整理"+b+"。",text=a+"留下资料，"+a+"整理名册。"+quote;
 const good=await run(text,quote,"整理",ref(a,0),ref(b,0));for(const k of ["relations","events"])assert.equal(good.out.layers[k].status,"success");assert.equal(good.out.roleOccurrenceReview,undefined);
 const bare=await run(text,quote,"整理",a,b);reason(bare,"ambiguousRole");assert.equal(row(bare.out).roles[0].kind,"outsideCitation");assert.ok(row(bare.out).roles[0].options.every(o=>!o.inCitation));
});
test("exact contract rejects tampering and frontend only exposes permitted current read-only coordinates",async()=>{
 const a="星茗社",b="青榉阁",s="👩🏽‍🔬"+a+"邀请"+b+"，"+a+"邀请"+b+"。";
 const {req,out}=await run(s,s,"邀请",a,b);const R=q=>q.roleOccurrenceReview.tasks.relations[0],role=q=>R(q).roles[0],o=q=>role(q).options[0];
 const changes=[
 q=>q.roleOccurrenceReview.revisionId="old",q=>q.roleOccurrenceReview.textHash="wrong",
 q=>o(q).start++,q=>o(q).occurrence++,q=>role(q).options.pop(),
 q=>role(q).optionCount++,q=>role(q).itemText="虚构词",q=>R(q).roles[0]=null,
 q=>role(q).kind="modelSelected",q=>role(q).omitted=2,q=>role(q).selectedStarts=[1],
 q=>q.roleOccurrenceReview.tasks.relations[0]=null,q=>q.roleOccurrenceReview.tasks.keywords=[R(q)]
 ];
 for(const bad of changes){const v=structuredClone(out);bad(v);assert.throws(()=>validateResponse(req,v),e=>e.code==="invalidRoleReview");}
 const doc={id:"d",currentRevisionId:req.revisionId,revision:{textBody:s,textHash:out.textHash},snapshot:{layers:{events:{status:"success"}}}};
 const job={id:"j",documentId:"d",revisionId:req.revisionId,request:req,response:out,state:out.status};
 const snap=structuredClone(doc.snapshot),opts={historical:false,canAnnotate:true};
 assert.equal(draftRoleOccurrenceOptions(doc,job,opts).length,2);
 for (const mutate of changes) {
  const response=structuredClone(out);
  mutate(response);
  assert.deepEqual(draftRoleOccurrenceOptions(doc,{...job,response},opts),[]);
 }
 const [r]=draftRoleOccurrenceOptions(doc,job,opts);const option=r.roles[0].options[1];
 assert.deepEqual(reviewLocation(s,{itemText:a,...option}),{start:positions(s,a)[1],end:positions(s,a)[1]+3,text:a});
 assert.deepEqual(doc.snapshot,snap);
 for(const setting of [{historical:true},{canAnnotate:false}])assert.deepEqual(draftRoleOccurrenceOptions(doc,job,{...opts,...setting}),[]);
 assert.deepEqual(draftRoleOccurrenceOptions({...doc,currentRevisionId:"old"},job,opts),[]);
 const bad=structuredClone(out);o(bad).start++;assert.deepEqual(draftRoleOccurrenceOptions(doc,{...job,response:bad},opts),[]);
 const hallucinated=await run(s,s,"邀请",a,"绝对不存在的语词");reason(hallucinated,"sourceMismatch");assert.equal(hallucinated.out.roleOccurrenceReview,undefined);
});
test("repeated citation, explicit sentence scope, and cap preserve global codepoint positions",async()=>{
 const a="梨棠",b="檀杉",c=a+"回访"+b+"，"+a+"回访"+b+"。",s=c+c;
 const r=await run(s,c,"回访",a,b,{occurrence:1});reason(r,"ambiguousRole");
 assert.deepEqual(row(r.out).roles[0].options.map(o=>o.occurrence),[2,3]);assert.equal(row(r.out).citation.start,Array.from(c).length);
 const scope=await run(c,c,"回访",{itemText:a,sentenceIndex:0},b);reason(scope,"ambiguousRole");assert.equal(row(scope.out).roles[0].kind,"roleSentence");
 const n=Array.from({length:9},()=>a+"回访"+b).join("，")+"。",heavy=await run(n,n,"回访",a,b);
 const role=row(heavy.out).roles[0];assert.equal(role.optionCount,9);assert.equal(role.options.length,8);assert.equal(role.omitted,1);
});
