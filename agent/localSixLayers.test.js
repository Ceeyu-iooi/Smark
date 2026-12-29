import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import test from "node:test";
import {annotate} from "./agent.js";
import {validateResponse} from "./contract.js";

const fixtures = [
  ["relations", "李青已把文件交给王芳。", "交给"],
  ["events", "李青已把文件交给王芳。", "交给"],
  ["sentiment", "我非常喜欢这台设备。", "POSITIVE"],
  ["intent", "请提供交接编号。", "REQUEST"],
  ["semantic", "主题：安全巡检。", "TOPIC"],
  ["errors", "我们要再接再励。", "TYPO"],
];
function bridge(request, previousResponse) {
  const p = spawnSync(process.execPath, ["agent/bridge.mjs"], {
    encoding: "utf8", timeout: 12000,
    input: JSON.stringify({action: "annotate", remoteConsent: false, request, previousResponse}),
  });
  assert.equal(p.status, 0, p.stderr + p.stdout);
  const output = JSON.parse(p.stdout);
  validateResponse(request, output);
  assert.equal(output.execution.networkCalls, 0);
  return output;
}
for (const [task, text, label] of fixtures) {
  test(`pure local bridge offers ${task} with no provider configuration`, () => {
    const request = {mode: "local", requestId: task, revisionId: "fixture", text, tasks: [task, "paragraphs"]};
    const out = bridge(request);
    assert.equal(out.layers[task].status, "success", JSON.stringify(out.layers[task].error));
    assert.ok(out.layers[task].result.items.some(item => item.label === label));
    assert.equal(out.layers[task].attempts[0].model, "localRules");
    assert.equal(out.layers.paragraphs.status, "success");
    const retried = bridge(request, out);
    assert.deepEqual(retried.layers[task].result, out.layers[task].result);
  });
}

test("six layers are independently attempted, abstain honestly, and don't break paragraphs", async () => {
  const request = {mode: "local", requestId: "none", revisionId: "fixture", text: "？！",
    tasks: [...fixtures.map(([task]) => task), "paragraphs"]};
  const out = await annotate(request, null, {mode: "local", providerCall: () => assert.fail("remote provider called")});
  validateResponse(request, out);
  assert.equal(out.execution.networkCalls, 0);
  for (const [task] of fixtures) {
    assert.equal(out.layers[task].status, "failed");
    assert.equal(out.layers[task].error.code, "localNoEvidence", task);
    assert.equal(out.layers[task].error.retryable, false);
  }
  assert.equal(out.layers.paragraphs.status, "success");
});
