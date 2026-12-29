import test from 'node:test';
import assert from 'node:assert/strict';
import {chartEntryPhase} from '../src/chartEntryMotion.js';

const initial={enabled:true,entered:false,intersecting:false,reduced:false,pageVisible:true,measurable:true}
test('入口仅在可见且页面活跃时启动',()=>{
  assert.equal(chartEntryPhase(initial),'wait')
  assert.equal(chartEntryPhase({...initial,intersecting:true}),'animate')
  assert.equal(chartEntryPhase({...initial,intersecting:true,pageVisible:false}),'wait')
})
test('减动立即落最终状态，不等待滚动',()=>{
  assert.equal(chartEntryPhase({...initial,reduced:true}),'static')
})
test('完成一次入口后数据、主题和尺寸更新不重播',()=>{
  assert.equal(chartEntryPhase({...initial,entered:true,intersecting:true}),'static')
  assert.equal(chartEntryPhase({...initial,entered:true,reduced:true}),'static')
  assert.equal(chartEntryPhase({...initial,entered:true,intersecting:false}),'static')
})
test('非统计页保留即时绘制，并等待非零尺寸',()=>{
  assert.equal(chartEntryPhase({...initial,enabled:false}),'static')
  assert.equal(chartEntryPhase({...initial,enabled:false,measurable:false}),'wait')
  assert.equal(chartEntryPhase({...initial,intersecting:true,measurable:false}),'wait')
})
