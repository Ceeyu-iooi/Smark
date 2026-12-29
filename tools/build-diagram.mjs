// SPDX-License-Identifier: AGPL-3.0-only
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {rmSync,mkdirSync,copyFileSync,readFileSync,writeFileSync,existsSync,mkdtempSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const revision='a72a92dfa6bf6d0a732d05a3d70eeb83fb19b7ef'
const digest='3b15611fb1bbacdaef54da9dea3e078ebacbb54277c4673eea9a8738b96a5fa1'
const out=resolve('frontend/dist/diagram')
const archive=resolve('profile/drawdb-source.tar.gz')
mkdirSync('profile',{recursive:true})
if(!existsSync(archive)){
  const response=await fetch('https://codeload.github.com/drawdb-io/drawdb/tar.gz/'+revision)
  if(!response.ok)throw Error('drawDB source unavailable')
  const bytes=Buffer.from(await response.arrayBuffer())
  if(createHash('sha256').update(bytes).digest('hex')!==digest)throw Error('Unexpected drawDB source')
  writeFileSync(archive,bytes,{flag:'wx'})
}
if(createHash('sha256').update(readFileSync(archive)).digest('hex')!==digest)throw Error('Unexpected drawDB source')
const cwd=mkdtempSync(resolve('profile/diagram-'))
try {
const run=(command,args)=>execFileSync(command,args,{cwd,stdio:'inherit'})
run('tar',['-xzf','../drawdb-source.tar.gz','--strip-components=1'])
run(process.execPath,[process.env.npm_execpath,'ci','--ignore-scripts','--no-audit','--no-fund'])
copyFileSync('tools/diagram.jsx',cwd+'/diagram.jsx')
copyFileSync('frontend/src/field/mysql.json',cwd+'/schema.json')
writeFileSync(cwd+'/index.html',`<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src blob: 'self'; object-src 'none'; form-action 'none'">
<title>Smark · drawDB</title></head><body theme-mode="light"><div id="root"></div><script type="module" src="/diagram.jsx"></script></body></html>`)
run(process.execPath,['node_modules/vite/bin/vite.js','build','--base','/diagram/','--outDir',out])
for(const file of ['LICENSE','diagram.jsx','schema.json'])copyFileSync(cwd+'/'+file,out+'/'+file)
copyFileSync(archive,out+'/drawdb-source.tar.gz')
copyFileSync('tools/build-diagram.mjs',out+'/build-diagram.mjs')
} finally {
  // Only remove the private working copy allocated by mkdtemp above.
  if(cwd.startsWith(resolve('profile/diagram-')))rmSync(cwd,{recursive:true,force:true})
}
