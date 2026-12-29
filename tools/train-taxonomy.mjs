// Synthetic spans only. Last two terms in every group are held out independently.
import {writeFileSync} from 'node:fs'
import {features,forward} from '../agent/classifier.js'
import predicates from '../agent/predicates.json' with {type:'json'}
const examples={
  PERSON:'李白 马斯克 李明 张某 王某 杜甫 李某 张明',
  ORGANIZATION:'清华大学 OpenAI 武汉大学 银河公司 东海大学 青禾集团 星辰大学 紫云公司',
  LOCATION:'武汉 东湖 广西玉林 西湖 湖北武汉 北海 广西南宁 南湖',
  TIME:'2026年12月 上午八点 下午三点 2025年8月 2020年1月 上午六点 上午九点 2027年4月',
  MONEY:'43万元 100美元 60元 2亿元 5美元 6万元 45美元 90万元',
  ROLE:'教授 工程师 董事长 教师 经理 副教授 副董事长 高级工程师',
  NATIONALITY:'汉族 中国籍 美国籍 回族 藏族 苗族 英国籍 满族',
  QUANTITY:'300台 20人 10个 5件 3台 4人 77台 82人',
  RATIO:'2.5% 三分之一 四分之一 3% 5% 五分之二 11% 九分之一',
  MEASURE:'30MHz 5公里 220V 8公里 24V 15MHz 12公里 40MHz',
  PRODUCT:'iPhone ChatGPT iPad MacBook GPT-4 iPhone15 iPhone16 ChatGPT4',
  TECHNOLOGY:'Transformer 深度学习 机器学习 神经网络 强化学习 自监督学习 联邦学习 迁移学习',
  WORK:'《三体》 《远方》 《星空》 《海岸》 《山河》 《春风》 《长河》 《蓝天》',
  DOCUMENT:'合同 身份证 借条 护照 劳动合同 驾驶证 销售合同 资格证',
  NAMED_EVENT:'北京冬奥会 杭州亚运会 世界杯 东京奥运会 上海博览会 全国大会 冬季运动会 伦敦奥运会',
  REGULATION:'《民法典》 ISO9001 《劳动法》 GB123 ISO14001 《公司法》 ISO45001 《合同法》',
  IDENTIFIER:'订单号A123 案号A1 DOI:10.1234/a 订单号B3 案号B6 订单号C0 订单号F7 案号A8',
  CONTACT:'a@example.org b@example.net 13800000000 13900000000 mail@example.org 13600000000 c@example.org 13700000000',
  NETWORK:'example.org https://example.com 192.0.2.1 example.net https://example.net 192.0.2.2 https://example.org 192.0.2.3'
}
let seed=1703
const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32)
function train(groups){
  const train=[],valid=[],test=[]
  const vector=()=>Array.from({length:24},()=>random()*.4-.2)
  const model={labels:Object.keys(groups),embedding:Object.create(null),output:Object.keys(groups).map(vector)}
  for(const [label,terms] of Object.entries(groups)){
    const words=terms.split(/[ |]/)
    test.push([words.pop(),label])
    valid.push([words.pop(),label])
    for(const word of words){
      train.push([word,label])
      for(const key of features(word))model.embedding[key]??=vector()
    }
  }
  function measure(rows){return rows.filter(([word,label])=>forward(model,word).label===label).length}
  let best=-1,weights
  for(let epoch=1;epoch<=80;epoch++){
    for(let i=train.length-1;i>0;i--){
      const j=Math.floor(random()*(i+1))
      ;[train[i],train[j]]=[train[j],train[i]]
    }
    for(const [word,label] of train){
      const {scores,inputs,scale,hidden}=forward(model,word)
      const grad=hidden.map(()=>0)
      model.output.forEach((row,k)=>{
        const delta=.14*(Number(label===model.labels[k])-scores[k])
        hidden.forEach((x,i)=>{grad[i]+=delta*row[i];row[i]+=delta*x})
      })
      for(const row of inputs)hidden.forEach((x,i)=>row[i]+=scale*grad[i]*(1-x*x))
    }
    if(epoch%10===0||epoch===1){
      const score=measure(valid)
      console.log(epoch,measure(train),train.length,score,valid.length)
      if(score>=best){best=score;weights=JSON.stringify(model,(_,x)=>typeof x==='number'?+x.toFixed(4):x)}
    }
  }
  const stored=JSON.parse(weights)
  console.log('test',test.filter(([w,l])=>forward(stored,w).label===l).length,test.length)
  return stored
}
writeFileSync(new URL('../agent/taxonomy.json',import.meta.url),JSON.stringify({entity:train(examples),relation:train(predicates)})+'\n')
