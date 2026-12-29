import test from "node:test";
import assert from "node:assert/strict";
import { structuralSentence } from "./speechStructure.js";
import { validateCoverage } from "./contract.js";

test("metadata requires the whole sentence, a real calendar date and no expressive marks",()=>{
  for(const s of ["）。","】。","2024年2月29日。","2019年12月3日"])assert.ok(structuralSentence(s),s);
  for(const s of ["2023年2月29日。","2020年13月1日","2024年1月0日","2024年1月1日？",
    "明天！","？","！","……","123","😄","收到2024年1月1日。","2024年1月1日举办。"])assert.ok(!structuralSentence(s),s);
});
test("strict mode, semantic, overlapping and partial date spans cannot use local exemption",()=>{
  const text="好。2024年2月29日。";
  const item={spans:[{start:0,end:2}]};
  for(const task of ["sentiment","intent"]){
    assert.throws(()=>validateCoverage(task,[item],text),{code:"incompleteLayer"});
    assert.throws(()=>validateCoverage(task,[item,item],text,true),{code:"overlappingOrderedLayer"});
    assert.throws(()=>validateCoverage(task,[{spans:[{start:0,end:3}]}],text,true),{code:"incompleteLayer"});
    assert.throws(()=>validateCoverage(task,[],"）。",true),{code:"incompleteLayer"});
  }
  assert.throws(()=>validateCoverage("semantic",[item],text,true),{code:"incompleteLayer"});
});
