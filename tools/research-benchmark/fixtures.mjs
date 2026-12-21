// Original examples, authored separately from predictions; not sampled from train.csv.
// Only the listed layers have exhaustive expectations. Omitted layers are unlabelled.
const person = s => ({label:'PERSON',span:s});
const date = s => ({label:'TIME',span:s});
const identity = (name,role) => ({label:'诉讼身份',subject:name,object:role});
export const fixtures = [
  {id:'civil-intro',text:'民事判决书\n原告：顾某。被告：陆某。',gold:{ner:[person('顾某'),person('陆某')],relations:[identity('顾某','原告'),identity('陆某','被告')],events:[]}},
  {id:'criminal-intro',text:'刑事判决书\n被告人：梅某。被害人：梁某。',gold:{ner:[person('梅某'),person('梁某')],relations:[identity('梅某','被告人'),identity('梁某','被害人')],events:[]}},
  {id:'four-unlinked',text:'参与名单：何某、邱某、沈某、焦某。',gold:{ner:['何某','邱某','沈某','焦某'].map(person),relations:[],events:[]}},
  {id:'clock',text:'档案开放日为2026年3月8日。',gold:{ner:[date('2026年3月8日')],relations:[]}},
  {id:'punctuation',text:'玻璃静静地反光。',gold:{ner:[],relations:[],errors:[]}},
  {id:'same-name-offset',text:'民事判决书\n原告：单某。被告：单某。',gold:{ner:[person(['单某',0]),person(['单某',1])],relations:[identity(['单某',0],'原告'),identity(['单某',1],'被告')],events:[]}},
  {id:'decision',text:'民事裁定书\n原告：费某。被告：许某。\n本院裁定如下：准许费某撤诉。',gold:{events:[{label:'裁判结果·准许撤诉',span:'本院裁定如下：准许费某撤诉。'}]}},
  {id:'quotation',text:'📝原告说：“雨停了。”',gold:{ner:[],relations:[]}},
];
