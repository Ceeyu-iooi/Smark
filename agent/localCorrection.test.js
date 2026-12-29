import test from "node:test";
import assert from "node:assert/strict";
import {localErrorsItems} from "./localErrors.js";

const inspect=text=>localErrorsItems(text,{localOnly:true});
test("local input confusions keep occurrence coordinates and protect literal material",()=>{
  const text="📄怎幺解决？怎幺解决？数据以经更新。";
  const items=inspect(text);
  assert.deepEqual(items.map(r=>[r.spans[0].start,r.itemText,r.suggestion]),[[1,"怎幺","怎么"],[6,"怎幺","怎么"],[13,"以经","已经"]]);
  for(const text of ["编号幺二三。","那幺妹是她的女儿。","以经济建设为中心。","他可以经常工作。","我正在在校学习。","他说“什幺”。","输入`什幺`后按键。","她因该项目获得表彰。"])
    assert.equal(inspect(text).length,0,text);
  assert.equal(inspect("我以经完成工作。")[0].suggestion,"已经");
  assert.equal(localErrorsItems("我以经完成工作。").length,0);
});
