import test from 'node:test'
import assert from 'node:assert/strict'
import {assertions,enrichEntities} from './taxonomy.js'
import {entityLabels,convertItems} from './contract.js'
import {annotate} from './agent.js'
import {randomUUID} from 'node:crypto'
import groups from './predicates.json' with {type:'json'}

test('19 类实体保留码点，包括组合单位、嵌套书名和重复词面',async()=>{
  const terms=['李白','广西玉林','OpenAI','上午八点','43万元','工程师','中国籍','300台','三分之一','30MHz','ChatGPT','深度学习','《三体》','借条','北京冬奥会','《民法典》','订单号A983','abc@example.org','https://example.org']
  const text='📖 '+terms.join('、')+'。工程师。'
  const output=await annotate({requestId:randomUUID(),revisionId:randomUUID(),text,tasks:['ner'],mode:'local'},null,
    {mode:'local',localNlp:{rows:[],tokens:[],engine:'hanlp-portable-1.8.6'},providerCall:()=>assert.fail('unexpected network')})
  const rows=output.layers.ner.result?.items||[]
  assert.equal(output.execution.networkCalls,0)
  for(const [i,term] of terms.entries())assert.ok(rows.some(row=>row.itemText===term && row.label===entityLabels[i]),term)
  assert.equal(rows.filter(r=>r.itemText==='工程师').length,2)
  for(const {itemText,spans} of rows)assert.equal(Array.from(text).slice(spans[0].start,spans[0].end).join(''),itemText)
})
test('十组关系保持原文方向，否定、转述不产生关系',()=>{
  const cases=['张某与李某是同事','张某任职于腾讯','黄鹤楼位于武汉','北京冬奥会举办于2022年','OpenAI开发ChatGPT','张某借款于李某','短路导致停机','计算机包含CPU','论文A引用论文B','机器学习属于人工智能']
  for(const [i,phrase] of cases.entries()){
    const [edge]=assertions('relations',phrase+'。')
    assert.ok(Object.values(groups)[i].split('|').includes(edge.label))
    assert.ok(phrase.startsWith(edge.subject.itemText))
    assert.ok(phrase.includes(edge.object.itemText))
  }
  assert.deepEqual(assertions('relations','据说甲购买乙。甲没有购买乙。'),[])
  assert.equal(assertions('relations','东岸坐落在江边。')[0].label,'坐落在')
})
test('事件角色不借用邻句；不拆出缩短的日期',()=>{
  const [event]=assertions('events','2026年1月2日，陈某在武汉，因设备故障，购买了配件，最终恢复生产。')
  assert.deepEqual(Object.values(event.roles).map(rows=>rows[0].itemText),['2026年1月2日','武汉','设备故障','恢复生产','陈某','配件'])
  const text='2036年2月1日上午八点'
  assert.equal(enrichEntities(text,convertItems('ner',[{label:'TIME',itemText:text}],text)).length,1)
})
