import test from "node:test";
import assert from "node:assert/strict";
import {smarkEnv} from "./env.js";
test("modern Smark agent settings override legacy aliases without losing explicit empty values",()=>{
  assert.equal(smarkEnv("DUAL_NLP",{SMARK_DUAL_NLP:"",SEMANOTE_DUAL_NLP:"1"}),"");
  assert.equal(smarkEnv("DUAL_NLP",{SEMANOTE_DUAL_NLP:"1"}),"1");
  assert.equal(smarkEnv("DUAL_NLP",{}),undefined);
});
