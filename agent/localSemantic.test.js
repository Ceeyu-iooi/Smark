import test from 'node:test';
import assert from 'node:assert/strict';
import {localSemanticItems as mark} from './localSemantic.js';
import {convertItems,toRaw,validateCoverage,labels} from './contract.js';

function checked(text){
  const actual=mark(text);
  validateCoverage('semantic',actual,text);
  const u=[...text]; const ids=new Set(); let prev=0;
  for(const it of actual){
    const [{start,end,surfaceText}]=it.spans;
    assert.ok(start>=prev&&end>start);assert.equal(u.slice(start,end).join(''),surfaceText);
    assert.equal(surfaceText,it.itemText);assert.ok(labels.semantic.includes(it.label));assert.ok(!ids.has(it.itemId));ids.add(it.itemId);prev=end;
  }
  const rebuilt=convertItems('semantic',toRaw('semantic',actual,text),text);
  const strip=xs=>xs.map(({itemId,...x})=>x);
  assert.deepEqual(strip(actual),strip(rebuilt));
  return actual;
}
const compact=t=>checked(t).map(x=>[x.itemText,x.label]);
const none=t=>assert.throws(()=>mark(t),e=>e.code==='localEvidenceInsufficient');

test('all five contract labels come from an actual document; repeated astral-offset spans roundtrip',()=>{
  const t='  🪷 本文探讨昼夜温差。\r\n气温下降，换言之，散热更快。\r\n步骤如下：\r\n① 核对样本\r\n② 核对样本\r\n总之，先做保温。';
  assert.deepEqual(compact(t),[
    ['🪷 本文探讨昼夜温差。','TOPIC'],['气温下降，','OTHER'],['换言之，散热更快。','EXPLANATION'],
    ['步骤如下：','TOPIC'],['① 核对样本','LIST_ITEM'],['② 核对样本','LIST_ITEM'],['总之，先做保温。','CONCLUSION'],
  ]);
});
test('repeated identical sentence surfaces point at different occurrences',()=>{
  const a=checked('说明：含水率下降。🫧\n说明：含水率下降。');
  assert.equal(a.filter(x=>x.label==='EXPLANATION').length,2);
  assert.notEqual(a[0].spans[0].start,a.at(-1).spans[0].start);
});
test('explicit discourse and clause roles across punctuation',()=>{
  assert.deepEqual(compact('本次会议重点讨论供电方案。旧线已停运，因此需要重新布线。理由：接线端子已经腐蚀。'), [
    ['本次会议重点讨论供电方案。','TOPIC'],['旧线已停运，','OTHER'],['因此需要重新布线。','CONCLUSION'],['理由：接线端子已经腐蚀。','EXPLANATION'],
  ]);
});
test('paired inline enumeration including marker-only prefixes and conclusions',()=>{
  assert.deepEqual(compact('首先，关闭水泵；其次，检查阀门；最后，排出余水。因此，应备好工具。').map(x=>x[1]),['LIST_ITEM','LIST_ITEM','LIST_ITEM','CONCLUSION']);
  assert.deepEqual(compact('一是排水，二是通风。').map(x=>x[1]),['LIST_ITEM','LIST_ITEM']);
});
test('do not infer a list from a solitary marker or arithmetic',()=>{
  for(const t of ['最后，天亮了。','一是奇数，二是偶数。','① 检查仪表'])none(t);
});
test('use explicit sections, nested peer lists, and continuation in the original source',()=>{
  const s='# 灯箱保养\n1. 断开电源，\n   并确认指示灯熄灭\n2. 清理外壳';
  const a=compact(s);
  assert.deepEqual(a,[['# 灯箱保养','TOPIC'],['1. 断开电源，\n   并确认指示灯熄灭','LIST_ITEM'],['2. 清理外壳','LIST_ITEM']]);
});
test('leave quoted speech, literal blocks and their fake conclusions unclassified',()=>{
  const s='本文探讨留样方法。\n他说：“综上所述，应该重新计算。”\n\n~~~md\n# 这里不是真标题\n结论：现场停工。\n~~~\n解释：校准记录存在偏差。';
  const a=compact(s);
  assert.deepEqual(a.filter(x=>x[1]!=='OTHER').map(x=>x[1]),['TOPIC','EXPLANATION']);
});
test('abstain rather than converting entirely residual input to a fake success',()=>{
  for(const t of ['👩‍💻……','今天下雨。街灯已经亮起。','为什么如此？','他说：“因此，需要停运。”','“因此”是一个连接词。','结论：待定。','综上所述，为什么不能采纳？','\u0060因此需要休会。\u0060','~~~\n主题：模拟\n~~~'])none(t);
  for(const t of [null,' ','\ud800','字'.repeat(10001)])assert.throws(()=>mark(t),e=>e.code==='invalidText');
});
test('do not treat punctuation or clues in code or parentheses as discourse boundaries',()=>{
  for(const t of ['他说（因此停课；例如今晚）。','输入\u0060，综上所述，结束。\u0060仍可记录。','有人解释了“所以然”的含义。'])none(t);
});
test('section metadata, copied steps, and examples never become real list items',()=>{
  const t='本章介绍店内清洁安排。\n访客原话：\n① 提前十天交货\n② 明天销毁旧样\n正文：\n结论：当天完成即可。';
  assert.deepEqual(compact(t).filter(x=>x[1]!=='OTHER').map(x=>x[1]),['TOPIC','CONCLUSION']);
});
test('classifier abstains on punctuation-heavy text at the request limit',()=>{
  none('，；'.repeat(5000));
});
