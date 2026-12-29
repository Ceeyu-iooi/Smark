import test from "node:test";
import assert from "node:assert/strict";
import {notificationTone} from "../src/notificationTone.js";
for(const [message,tone] of [
  ["标注已保存","success"],["文件导出完成","success"],["已保存的更改提交失败","error"],["操作未完成","error"],
  ["请选择文本","warning"],["文档已存在","warning"],["已选择 2 项","info"],["正在加载","info"]]){
  test(message,()=>assert.equal(notificationTone(message),tone));
}
