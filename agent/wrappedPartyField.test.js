import test from 'node:test';
import assert from 'node:assert/strict';
import { annotate } from './agent.js';
import { validateResponse } from './contract.js';
import { collectParties } from './judgmentParties.js';

test('孤立身份栏换行后的脱敏姓名仍按原始码点生成有向角色边',async()=>{
  const text='📄民事判决书\r\n原告：\r\n  顾某。\r\n被告：\n　陆某。';
  const req={requestId:'wrapped',revisionId:'synthetic',text,tasks:['relations']};
  const result=await annotate(req,null,{mode:'local',useCache:false});
  validateResponse(req,result);
  assert.equal(result.layers.relations.status,'success');
  assert.deepEqual(result.layers.relations.result.items.map(({subject,object})=>{
    const {start,end}=subject.spans[0];
    assert.equal(Array.from(text).slice(start,end).join(''),subject.itemText);
    return [subject.itemText,object.itemText];
  }),[['顾某','原告'],['陆某','被告']]);
});
test('缺冒号、空行、叙述语句或另一栏不得补造当事人',()=>{
  for(const text of ['原告\n张某。','原告：\n\n张某。','原告：\n张某曾来访。','原告：\n代理人：张某。','旁听记录称原告：\n张某。','原告：\n张某、李某。'])
    assert.equal(collectParties(text).introductions.length,0);
});
