import fs from 'node:fs'
import {join,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {zstdDecompressSync} from 'node:zlib'
import {readConfiguration,renderConfiguration} from '../core/dsh-host/configuration-file.mjs'
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
assert.equal(process.env.RUNNER_OS,'Windows')
const qa=join(process.env.RUNNER_TEMP,'transition-qa'),evidence=join(qa,'evidence')
const app=join(process.env.LOCALAPPDATA,'Programs','EduWork','eduwork-chatecnu')
const data=join(process.env.LOCALAPPDATA,'EduWork','eduwork-chatecnu')
const product=join(app,'resources/product'), home=join(data,'data/eduwork-chatecnu-electron/dsh')
const receipt=join(data,'.eduwork-migration.json'), registry=join(home,'storages/workspace.json')
const config=join(data,'config/eduwork.jsonc'),sessionPath=join(qa,'after-migration.json')
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''))
const write=(p,x)=>{fs.mkdirSync(join(p,'..'),{recursive:true});fs.writeFileSync(p,JSON.stringify(x,null,2))}
const hash=async p=>{const h=createHash('sha256');for await(const b of fs.createReadStream(p))h.update(b);return h.digest('hex')}
const migrated=process.env.SCENARIO==='migrated', action=process.argv[2]
const seed=migrated?read(join(qa,'profile-baseline.json')):null
const ws=join(data,'workspaces','after-install'), att=join(home,'attachments/v1/ab/cd/after-install'), doc=join(ws,'after.txt')
const oldWS=join(data,'workspaces','rehearsal-course')
const stored=join(qa,'installed-baseline.json')
const idFile=join(app,'resources/app/eduwork.desktop.json')
const ver='0.4.18-dev.20261210.1'
const {chromium}=createRequire(join(product,'d/package.json'))('playwright-core')
async function verify(){
 const before=read(stored)
 for(const [p,digest] of Object.entries(before.files))assert.equal(await hash(p),digest)
 const reg=read(registry).tables.workspaces
 const session=read(sessionPath)
 const histories=fs.readdirSync(join(home,'sessions'),{recursive:true}).filter(p=>p.endsWith('session.v4.jsonl.zstd'))
 for(const [id,item,workspace] of [['qa-later',session,ws],...(migrated?[['qa-in',seed.session,oldWS]]:[])]){
   assert.equal(reg[id].path,workspace)
   assert.ok(reg[id].sessionIds.includes(item.id))
   const log=histories.find(p=>p.split(/[\\/]/).includes(item.id))
   assert.ok(log)
   const text=zstdDecompressSync(fs.readFileSync(join(home,'sessions',log))).toString()
   assert.ok(text.includes(item.text))
   assert.ok(text.split('\n')[0].includes(JSON.stringify(workspace).slice(1,-1)))
 }
 if(migrated)assert.equal(reg['qa-ex'].path,seed.external)
 assert.equal((await readConfiguration(config)).value.features.maxConcurrentRequests,3)
 assert.equal(read(idFile).productVersion,action==='update'?'0.4.17-dev.20261210.1':ver)
 console.log('Verified installed version, workspace registry, histories, preferences and files',action)
}
if(action==='seed'){
 const conf=await readConfiguration(config)
 const next={...conf.value,features:{...conf.value.features,maxConcurrentRequests:3},desktop:{...conf.value.desktop,closeAction:'exit'}}
 fs.writeFileSync(config,renderConfiguration(conf.text,next))
 write(doc,{added:'after installation'});write(att,{added:'after installation'})
 execFileSync(join(app,'resources/runtime/node.exe'),[resolve('qa-rehearsal/upgrade-session-fixture.mjs'),product,home,ws,sessionPath],{stdio:'inherit'})
 const session=read(sessionPath)
 const reg=fs.existsSync(registry)?read(registry):{unit:{name:'workspace',version:2},global:{initialized:true,workspaceIds:[],archivedSessionIds:[],pinnedSessionIds:[],defaultWorkspaceId:'qa-later'},tables:{workspaces:{}}}
 const at=new Date().toISOString()
 reg.global.workspaceIds.push('qa-later')
 reg.tables.workspaces['qa-later']={path:ws,title:'After migration',sessionIds:[session.id],createdAt:at,updatedAt:at}
 write(registry,reg)
 const files={}
 for(const p of [doc,att,...(migrated?[receipt,join(oldWS,'合成作业.txt'),join(home,'attachments/v1/ab/cd/synthetic'),...Object.keys(seed.files)]:[])])files[p]=await hash(p)
 write(stored,{files})
 process.exit(0)
}
if(action==='verify'){await verify();process.exit(0)}
const browser=await chromium.connectOverCDP('http://127.0.0.1:18826')
const page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('dsh-app://app/'))
assert.ok(page)
const log={action,phase:'start'}
const save=()=>{write(join(evidence,action+'.json'),log);console.log('UI phase',JSON.stringify({action,phase:log.phase,settings:log.settings,readyMs:log.readyMs,sha:log.fileSHA256}))}
const buttons=()=>page.evaluate(()=>Array.from(document.querySelectorAll('button')).map(b=>b.innerText?.trim()).filter(x=>x&&/更新|下载|版本|重启|开发版|公测版/.test(x)).slice(-15))
const button=name=>page.locator('button').filter({hasText:new RegExp('^'+name+'$')}).last()
const click=async(name,timeout=40000)=>{
 const b=button(name)
 await b.waitFor({state:'visible',timeout})
 await page.waitForFunction(x=>[...document.querySelectorAll('button')].some(b=>b.textContent===x&&!b.disabled&&b.ariaDisabled!=='true'),name,{timeout})
 await b.evaluate(el=>el.click())
}
try{
 await verify()
 await page.waitForFunction(()=>document.body?.innerText?.length>8,null,{timeout:60000})
 const ready=await page.evaluate(async()=>{
   const method='settings/describe'
   const resp=await fetch('/api/'+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:'qa-real-desktop',method,payload:{args:{}}})})
   return !!(await resp.json()).result?.ok
 })
 assert.ok(ready)
 log.settings=ready
 if(action==='cold'){log.phase='verified';save();process.exit(0)}
 const feed=fs.readFileSync(join(app,'resources/app-update.yml'),'utf8')
 assert.ok(feed.includes('https://ecnunic-data-cdn.oss-cn-shanghai.aliyuncs.com/chatecnu-work/qa/windows-migration/20261210-42bd7a/installed'))
 assert.equal(feed.includes('useMultipleRangeRequest: false'),!migrated || process.env.SINGLE_RANGES==='yes')
 log.phase='open panel';save()
 await page.evaluate(()=>window.dispatchEvent(new Event('eduwork:open-updates')))
 await button('开发版').waitFor({state:'visible',timeout:45000})
 if(await button('开发版').getAttribute('aria-checked')!=='true')await click('开发版')
 log.phase='check';save()
 await button('下载更新').waitFor({state:'visible',timeout:90000})
 assert.ok((await page.locator('body').innerText()).includes(ver),'Unexpected version offered')
 const start=Date.now()
 await click('下载更新')
 log.phase='downloading';save()
 await button('立即重启更新').waitFor({state:'visible',timeout:600000})
 log.readyMs=Date.now()-start
 const pending=join(process.env.LOCALAPPDATA,'eduwork-installer-eduwork-chatecnu-updater','pending')
 const downloads=fs.readdirSync(pending).filter(x=>x.endsWith('.exe'))
 assert.equal(downloads.length,1)
 log.fileSHA256=await hash(join(pending,downloads[0]))
 assert.equal(log.fileSHA256,'550ee1e305ab68c5c54ab128d4ff688970510abb96a12a0ee5b0e9ffe4cdf78f')
 log.phase='restart action';log.installAt=new Date();save()
 await click('立即重启更新')
 log.phase='invoked';save()
 process.exit(0)
}catch(e){
 log.buttons=await buttons().catch(()=>[])
 log.alerts=await page.evaluate(()=>Array.from(document.querySelectorAll('[role=alert], [class*=error]')).map(x=>x.innerText?.slice(0,150)?.replace(/https?:\/\/\S+/g,'[url]')).filter(Boolean).slice(-4)).catch(()=>[])
 save();console.log(log);throw e
}
