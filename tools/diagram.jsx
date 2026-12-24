// SPDX-License-Identifier: AGPL-3.0-only
// Separate, local drawDB entry. No Smark API access or schema writes.
import ReactDOM from 'react-dom/client'
import {MemoryRouter, Routes, Route} from 'react-router-dom'
import {LocaleProvider} from '@douyinfe/semi-ui'
import zh from '@douyinfe/semi-ui/lib/es/locale/source/zh_CN'
import Editor from './src/pages/Editor'
import Templates from './src/pages/Templates'
import {db} from './src/data/db'
import i18n from './src/i18n/i18n'
import './src/index.css'
import schema from './schema.json'

// The upstream control panel is mounted even with the header hidden.
const embeddedStyle=document.createElement('style')
embeddedStyle.textContent='#root .theme div.border-b:has(>nav.whitespace-nowrap){display:none}'
document.head.appendChild(embeddedStyle)

async function open(){
  await i18n.changeLanguage('zh')
  const diagramId='smark-mysql-'+schema.tables[0].id
  await db.transaction('rw',db.diagrams,async()=>{
    if(await db.diagrams.where('diagramId').equals(diagramId).first())return
    await db.diagrams.add({...schema,name:schema.title,diagramId,lastModified:Date.now(),
      references:schema.relationships,areas:schema.subjectAreas,pan:{x:770,y:830},
      zoom:Math.max(.2,Math.min(.8,(innerWidth-360)/1560,(innerHeight-60)/1800))})
  })
  ReactDOM.createRoot(document.getElementById('root')).render(
    <LocaleProvider locale={zh}><MemoryRouter initialEntries={['/editor/diagrams/'+diagramId+'?hideHeader=force']}>
      <Routes><Route path="/templates" element={<Templates/>}/>
        <Route path="/editor" element={<Editor/>}/>
        <Route path="/editor/diagrams/:id" element={<Editor/>}/>
        <Route path="/editor/templates/:id" element={<Editor/>}/>
        <Route path="*" element={<Editor/>}/></Routes>
    </MemoryRouter></LocaleProvider>)
}
open().catch(()=>{document.getElementById('root').textContent='无法打开本地结构副本，请检查浏览器存储权限。'})
