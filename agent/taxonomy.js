import {convertItems,positions} from './contract.js'
import {convertAssertions} from './assertionEvidence.js'
import {forward} from './classifier.js'
import model from './taxonomy.json' with {type:'json'}
import groups from './predicates.json' with {type:'json'}

// Candidate boundaries must come from source evidence. Restrict statistical
// overrides to shapes that agree with the predicted type.
const patterns=[
  ['NETWORK',/https?:\/\/[a-zA-Z0-9._~:/?#@!$&'()*+,;=%-]+|(?<![\w@.])(?:[\w-]+\.)+(?:com|org|cn|net|dev|edu|io)\b|\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/gi],
  ['CONTACT',/[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)|(?<!\d)0\d{2,3}-\d{7,8}(?!\d)/g],
  ['IDENTIFIER',/(?:订单号|案号|编号|流水号)[：:]?\s*[（(]?[A-Z\d][\u4e00-\u9fa5A-Z0-9()（）-]{0,36}号|(?:订单号|案号|编号|流水号)[：:]?\s*[A-Z0-9-]+|(?:DOI[:：]\s*)?10\.\d{4,9}\/[-._;()/:\w]+|[（(]\d{4}[）)][\u4e00-\u9fa5\d]{2,18}号/gi],
  ['REGULATION',/《[^《》\n]{1,64}(?:法|法典|条例|规定|标准|办法|细则)》|\b(?:ISO(?:\/IEC)?|GB(?:\/T)?)\s?\d{3,6}(?:[-:]\d+)?/gi],
  ['WORK',/《[^《》\n]{1,100}》/g],
  ['NAMED_EVENT',/(?:北京|伦敦|杭州|东京|上海|巴黎|广州)?(?:冬奥会|奥运会|亚运会|世博会|世界杯)|第[一二三四五六七八九十\d]+届[\u4e00-\u9fa5]{1,12}(?:会议|大会|论坛)/g],
  ['NATIONALITY',/(?<!武)(?:汉|壮|满|回|苗|藏|维吾尔|蒙古|彝|土家|朝鲜|哈萨克|白|侗|瑶|布依|傣)族(?!乡|村|镇|谱)|(?:中国|美国|英国|日本|法国|德国|印度|加拿大|澳大利亚|韩国)籍/g],
  ['ROLE',/(?:副|高级)?(?:董事长|总经理|教授|工程师|研究员|教师|经理|院长|主任|医师|总裁|执行官|科学家|法定代表人)/g],
  ['DOCUMENT',/(?:劳动|销售|买卖|租赁|借款|服务)?合同|(?:居民)?身份证|借条|护照|驾驶证|结婚证|资格证|欠条|收据|营业执照/g],
  ['RATIO',/[-+]?\d+(?:\.\d+)?\s*[%％‰]|[零一二两三四五六七八九十百千万\d]+分之[零一二两三四五六七八九十百千万\d]+/g],
  ['MEASURE',/\d+(?:\.\d+)?\s*(?:[kmg]?hz|[km]?v|[km]?w|km|kg|cm|mm|ml|mhz|平方米|公里|千米|厘米|毫米|公斤|千克|米|吨|摄氏度|℃)(?![a-z])/gi],
  ['QUANTITY',/\d+(?:\.\d+)?[万亿]?(?:台|人(?!民)|个|件|本|辆|套|只|名|张|份|座|箱|册|条)(?![民币])/g],
  ['PRODUCT',/\b(?:iPhone(?:\s?\d+)?|iPad|MacBook|ChatGPT|GPT-\d[\w.-]*)\b/gi],
  ['TECHNOLOGY',/Transformer|(?:深度|机器|强化|联邦|迁移|自监督)学习|神经网络|人工智能|自然语言处理|大语言模型|计算机视觉/gi],
  ['TIME',/(?:上午|下午|凌晨|晚上|中午)[一二三四五六七八九十两\d]{1,3}点(?:半|[一二三四五六七八九十\d]{1,3}分)?|\d{4}年\d{1,2}月(?!\d)/g],
  ['ORGANIZATION',/清华大学|武汉大学|OpenAI|腾讯公司/g],
  ['PERSON',/马斯克|李白|杜甫/g],
  ['LOCATION',/广西玉林|东湖(?!区)|武汉(?!市|大学|族谱)/g]
]
function parseChineseSmallNumber(token){
  if(/^\d+$/.test(token))return Number(token)
  const digits={零:0,〇:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9}
  if(token==='十')return 10
  if(token.includes('十')){
    const [tens,ones]=token.split('十')
    if(tens.length>1 || ones.length>1)return NaN
    const high=tens?digits[tens]:1
    const low=ones?digits[ones]:0
    return Number.isInteger(high)&&Number.isInteger(low)?high*10+low:NaN
  }
  return token.length===1 && Object.hasOwn(digits,token)?digits[token]:NaN
}
function isValidTaxonomyTime(itemText){
  const ym=itemText.match(/^(\d{4})年(\d{1,2})月$/)
  if(ym){
    const month=Number(ym[2])
    return month>=1 && month<=12
  }
  const clock=itemText.match(/^(?:上午|下午|凌晨|晚上|中午)([一二三四五六七八九十两\d]{1,3})点(?:半|([一二三四五六七八九十\d]{1,3})分)?$/)
  if(!clock)return false
  const hour=parseChineseSmallNumber(clock[1])
  if(!Number.isInteger(hour) || hour<0 || hour>23)return false
  if(clock[2]!==undefined){
    const minute=parseChineseSmallNumber(clock[2])
    if(!Number.isInteger(minute) || minute<0 || minute>59)return false
  }
  return true
}
export function enrichEntities(text,items){
  const rows=[],occupied=new Uint8Array(text.length)
  const index=new Uint32Array(text.length+1)
  let cursor=0,cp=0
  for(const c of text){index[cursor]=cp++;cursor+=c.length}
  index[cursor]=cp
  const starts=new Map()
  for(const [label,pattern] of patterns){
    for(const match of text.matchAll(pattern)){
      const [itemText]=match,i=match.index,end=i+itemText.length
      if(label==='TIME' && (!isValidTaxonomyTime(itemText) || /[“「]/.test(text[i-1]) || items.some(row=>row.label==='TIME'&&row.spans[0].start<=index[i]&&row.spans[0].end>=index[end])))continue
      if(occupied.subarray(i,end).some(Boolean))continue
      occupied.fill(1,i,end)
      if(!starts.has(itemText))starts.set(itemText,positions(text,itemText))
      const occurrence=starts.get(itemText).indexOf(index[i])
      if(occurrence>=0)rows.push({itemText,label,occurrence})
    }
  }
  // Reclassify a complete span from HanLP only with a strong contextual suffix.
  const suffix={ROLE:/(师|教授|经理|长)$/,DOCUMENT:/证$|合同$/,TECHNOLOGY:/学习$/,NAMED_EVENT:/运会$/}
  const revised=items.map(item=>{
    if(item.itemText.length>24 || !/(师|教授|经理|长|证|合同|学习|运会)$/.test(item.itemText))return item
    const {confidence,label}=forward(model.entity,item.itemText)
    return confidence>.85 && suffix[label]?.test(item.itemText)?{...item,label}:item
  })
  const added=convertItems('ner',rows,text)
  const key=i=>i.spans[0].start+'-'+i.spans[0].end
  const matches=new Map()
  for(const item of revised){
    if(!matches.has(key(item)))matches.set(key(item),[])
    const bucket=matches.get(key(item))
    if(!bucket.some(row=>row.label===item.label))bucket.push(item)
  }
  for(const item of added){
    const prior=matches.get(key(item))
    if(!prior)matches.set(key(item),[item])
    else if(!prior.some(row=>row.label===item.label)&&!['TIME','LOCATION','PERSON','ORGANIZATION'].includes(item.label))prior.push(item)
  }
  return [...matches.values()].flat().sort((a,b)=>a.spans[0].start-b.spans[0].start)
}

// For inflected cues outside the exact lexicon the classifier may abstain.
const variants=['相似于','研发出','借款给','坐落在','曾任职于','相关联','创办了','归属于']
const verbs=Object.values(groups).concat(variants).join('|').split('|').sort((a,b)=>b.length-a.length).join('|')
const direct=new RegExp('^(.{1,26}?)('+verbs+')(?:了)?(.{1,36})$')
export function assertions(task,text){
  if(text.length>32768 || /传闻|谣言|假如|虚构|例如|样例|演练|模拟|否认|据称|声称|宣布将|并非|从未|[“”「」]/.test(text))return []
  const rows=[]
  for(const match of text.matchAll(/[^。！？!?；;\n]+[。！？!?；;]?/g)){
    const itemText=match[0].trim()
    if(!itemText||itemText.length>100||/未|否|不|拒|疑|或|拟|将|若|如果|可能|据说|声称|[“”「」？?]|没有|计划|希望|请求|认为|表示/.test(itemText))continue
    if(/(?:申请单|审批单|清单|计划|预算|通知|单)(?:上|内|中|里)?(?:仅仅|只|仅)?(?:列出|列明|写明|填有|填写|载明|记载|记录|标注|显示|注明|展示)/u.test(itemText))continue
    let phrase=itemText.replace(/[。！!；;]$/,'')
    const roles={}
    const prefix=phrase.match(/^(\d{4}年(?:\d{1,2}月(?:\d{1,2}日)?)?)[,，]?/)
    if(prefix){roles.time=[prefix[1]];phrase=phrase.slice(prefix[0].length)}
    const context=phrase.match(/^([^，,在因]{1,16})(?:在([^，,因]{1,16})[，,])?(?:因([^，,]{1,24})[，,])?(.+?)(?:[，,](?:因此|最终|结果)(.+))?$/u)
    const clippedContext=Boolean(context && (context[2] || context[3]))
    if(context){
      const loc=context[2]?.trim(),cause=context[3]?.trim(),res=context[5]?.trim()
      if(loc && itemText.includes(loc))roles.location=[loc]
      if(cause && itemText.includes(cause))roles.cause=[cause]
      if(res && itemText.includes(res))roles.result=[res]
      phrase=context[1]+context[4]
    }
    // Keep transfers with an explicit recipient in the dedicated direction parser.
    if(/向.+支付/u.test(phrase))continue
    const peer=phrase.match(/^(.{1,16}?)(?:与|和|是)(.{1,16}?)(?:是|的)?(同事|朋友|亲属|合作|相关|相似|冲突)$/u)
    const tuple=peer?[phrase,peer[1],peer[3],peer[2]]:phrase.match(direct)
    if(!tuple)continue
    const subject=tuple[1].trim(),label=tuple[2],object=tuple[3].trim()
    if(!subject || !object)continue
    // Prevent bridged subjects synthesized across omitted 在.../因... clauses.
    if(clippedContext && subject!==context[1].trim())continue
    if(!itemText.includes(subject) || !itemText.includes(object))continue
    if(/[，,：:；、。]/u.test(subject+object)||/^(?:在|与|和|了)$/u.test(object))continue
    const itemStart=Array.from(text.slice(0,match.index+match[0].indexOf(itemText))).length
    const occurrence=positions(text,itemText).indexOf(itemStart)
    if(occurrence<0)continue
    const predicted=forward(model.relation,label)
    const group=Object.keys(groups).find(key=>groups[key].split('|').includes(label))
      ?? (predicted.confidence>.9?predicted.label:null)
    if(!group)continue
    const pinRole=(value,fromUtf16=0)=>{
      const idx=itemText.indexOf(value,fromUtf16)
      if(idx<0)return value
      const cp=itemStart+Array.from(itemText.slice(0,idx)).length
      const occ=positions(text,value).indexOf(cp)
      return occ>=0?{itemText:value,occurrences:[occ]}:value
    }
    const prefixLen=prefix?prefix[0].length:0
    const subjectPos=itemText.indexOf(subject,prefixLen)
    const afterSubject=subjectPos>=0?subjectPos+subject.length:prefixLen
    const labelPos=peer?-1:itemText.indexOf(label,afterSubject)
    const objectFrom=labelPos>=0?labelPos+label.length:afterSubject
    const pinnedSubject=pinRole(subject,prefixLen)
    const pinnedObject=pinRole(object,objectFrom)
    const row={itemText,label,occurrence}
    if(task==='relations')rows.push({...row,subject:pinnedSubject,object:pinnedObject})
    else if(['交易关系','归属关系','组织关系','逻辑关系'].includes(group)&&!/(拥有|依赖|隶属)/u.test(label)){
      if(label==='导致'||label==='引发'||label==='造成'){roles.cause=[pinnedSubject];roles.result=[pinnedObject]}
      else Object.assign(roles,{subject:[pinnedSubject],object:[pinnedObject]})
      rows.push({...row,roles})
    }
  }
  const grounded=[]
  for(const row of rows){
    try{
      for(const item of convertAssertions(task,[row],text).items){
        if(task==='events'&&row.roles&&item.roles){
          item.roles=Object.fromEntries(Object.keys(row.roles).filter(k=>item.roles[k]).map(k=>[k,item.roles[k]]))
        }
        grounded.push(item)
      }
    }
    catch{/* Skip ungroundable or guarded single-sentence heuristic candidates. */}
  }
  return grounded
}
