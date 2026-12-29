import assert from "node:assert/strict";
import {request} from "node:http";
const text="岸线监测站校验盐度探测器。盐度探测器的校准需要标准溶液。";
const body=JSON.stringify({text,raw:["盐度探测器","校准"],top:["盐度探测器","校准"],phrase:["盐度探测器","标准溶液"]});
const response=await new Promise((resolve,reject)=>{
  const r=request({hostname:"127.0.0.1",port:8091,path:"/v1/keywords",agent:false,method:"POST",
    signal:AbortSignal.timeout(4000),headers:{"content-type":"application/json","content-length":Buffer.byteLength(body)}},async res=>{
    try {
      assert.equal(res.statusCode,200);
      const buffers=[];let n=0;
      for await(const b of res){n+=b.length;assert.ok(n<=16000);buffers.push(b);}
      resolve(JSON.parse(Buffer.concat(buffers).toString("utf8")));
    } catch(e){res.destroy();reject(e);}
  });
  r.on("error",reject);
  r.end(body);
});
assert.equal(response.schema,1);
assert.equal(response.state,"ranked");
assert.ok(Array.isArray(response.words)&&response.words.length&&response.words.every(w=>typeof w==="string"&&text.includes(w)));
console.log("Local keyword worker synthetic probe passed");
