import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceOrb, facePose, orbModes, ringAngle } from '../src/orbSpecimen.js';

const clock = () => ({ time: 0, rings: [0, 0, 0] });
test('原球粒子间隔 40°，各轨相位偏移 9°', () => {
  const deg = rad => Math.round(rad * 180 / Math.PI);
  assert.equal(deg(ringAngle(1, 5) - ringAngle(1, 4)), 40);
  assert.equal(deg(ringAngle(2, 5) - ringAngle(1, 5)), 9);
});
test('显示的周期就是轨道实际的周期；中轨反向且切换不会重置相位', () => {
  for (const m of orbModes) {
    const c = clock(); advanceOrb(c, .5, m);
    assert.equal(c.rings[0], .5 / m.periods[0]);
    assert.equal(c.rings[1], -.5 / m.periods[1]);
    assert.equal(c.rings[2], .5 / m.periods[2]);
  }
  const c=clock(); advanceOrb(c,.25,orbModes[0]); const phase=c.rings[0];
  advanceOrb(c,.25,orbModes[1]); assert.equal(c.rings[0],phase+.25/1.6);
});
test('双眼在五秒周期内合拢后张开并轻微侧看', () => {
  assert.equal(facePose(0).blink,1);
  assert.ok(Math.abs(facePose(2.2).blink-.1)<1e-8);
  assert.ok(Math.abs(facePose(2.35).blink-1)<1e-8);
  assert.ok(facePose(3.6).glance>.99);
});
