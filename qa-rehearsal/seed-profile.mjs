import fs from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
const root=path.dirname(fileURLToPath(import.meta.url))
const src=path.join(root,'windows-upgrade-full','EduWork-ECNU')
const home=path.join(src,'data','eduwork-chatecnu-electron','dsh')
const internal=path.join(src,'workspace','rehearsal-course')
const external=path.join(root,'external-course')
const put=async (file,body)=>{await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,body)}
const config=path.join(src,'config','eduwork.jsonc')
assert.equal(JSON.parse(await fs.readFile(path.join(src,'release.json'))).version,'0.4.15')
const receipt=path.join(root,'profile-baseline.json')
if(await fs.stat(receipt).catch(()=>null))throw Error('Profile already seeded')
await fs.copyFile(config,path.join(root,'original-config.jsonc'),1)
assert.match(await fs.readFile(config,'utf8'),/"maxConcurrentRequests"\s*:\s*2/)
const att=path.join(home,'attachments','v1','ab','cd','synthetic')
const checkFiles=[path.join(internal,'合成作业.txt'),path.join(external,'对照.txt'),att]
for(const p of checkFiles)await put(p,'QA '+path.basename(p)+' '+String.fromCharCode(10))
const fixtureFile=path.join(root,'session-fixture.json')
execFileSync(path.join(src,'resources','runtime','node.exe'),[path.join(root,'upgrade-session-fixture.mjs'),path.join(src,'resources','product'),home,internal,fixtureFile],{stdio:'inherit'})
const session=JSON.parse(await fs.readFile(fixtureFile))
const now=new Date().toISOString()
const entry=(title,dir,ids)=>({path:dir,title,sessionIds:ids,createdAt:now,updatedAt:now})
const registry={unit:{name:'workspace',version:2},global:{initialized:true,workspaceIds:['qa-in','qa-ex'],archivedSessionIds:[],pinnedSessionIds:[],defaultWorkspaceId:'qa-in'},tables:{workspaces:{'qa-in':entry('校内工作区测试',internal,[session.id]),'qa-ex':entry('校外目录测试',external,[])}}}
await put(path.join(home,'storages','workspace.json'),JSON.stringify(registry))
const files={}
for(const p of checkFiles)files[p]=createHash('sha256').update(await fs.readFile(p)).digest('hex')
const release=JSON.parse(await fs.readFile(path.join(src,'RELEASE-MANIFEST.json')))
const row=release.files.find(r=>r.path==='resources/update/EduWork-Updater.exe')
const exe=path.join(root,'original-0415-updater.exe')
await fs.copyFile(path.join(src,row.path),exe,1)
assert.equal(createHash('sha256').update(await fs.readFile(exe)).digest('hex'),row.sha256)
await put(receipt,JSON.stringify({src,home,internal,external,att,files,session,originalUpdaterSHA256:row.sha256},null,2))
