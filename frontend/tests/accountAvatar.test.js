import test from "node:test";
import assert from "node:assert/strict";
import {avatars,avatarSrc,avatarFileError} from "../src/avatars.js";
const id="ccd14aa1-cdb5-4743-b81f-9fb62541a4be", rev="e4217c50-186b-4903-b90d-ce8f9bea5f9f";
test("same-origin avatar revisions; presets remain compatible for missing / legacy identities",()=>{
  assert.equal(avatarSrc({id,avatar:4}),avatars[4]);
  assert.equal(avatarSrc({id,avatarRevision:rev}),"/api/v1/auth/avatars/"+id+"/"+rev);
  assert.equal(avatarSrc({id:31,avatarUserId:id,avatarRevision:rev}),"/api/v1/auth/avatars/"+id+"/"+rev);
  assert.equal(avatarSrc({id:"local",avatarRevision:rev}),"/api/v1/auth/avatars/local/"+rev);
  for(const invalid of [{id:"https://other.invalid/x",avatarRevision:rev},{id,avatarRevision:"../x"},null,{avatar:-1}])
    assert.equal(avatarSrc(invalid),avatars[0]);
});
test("avatar file affordance distinguishes type and size",()=>{
  assert.match(avatarFileError({type:"image/svg+xml",size:5}),/PNG/);
  for(const size of [0,2*1024*1024+1]) assert.match(avatarFileError({type:"image/png",size}),/2 MB/);
  assert.equal(avatarFileError({type:"image/jpeg",size:2*1024*1024}),"");
});
