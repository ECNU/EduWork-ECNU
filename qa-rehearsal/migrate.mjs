import assert from 'node:assert/strict'
import {createReadStream} from 'node:fs'
import fs from 'node:fs/promises'
import {join,relative,basename,resolve} from 'node:path'
import {Readable} from 'node:stream'
import {zstdDecompressSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {createRequire,registerHooks} from 'node:module'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
assert.equal(process.env.GITHUB_ACTIONS,'true')
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
const qa=join(process.env.RUNNER_TEMP,'transition-qa')
const file=async p=>JSON.parse((await fs.readFile(p,'utf8')).replace(/^\uFEFF/,''))
const seed=await file(join(qa,'profile-baseline.json'))
const {src,internal,external,att,files,session}=seed
const mod=resolve('core/dsh-electron/src')
const semver=createRequire(resolve('core/scripts/electron-builder/package.json')).resolve('semver')
const hook=registerHooks({resolve(id,ctx,next){return next(id==='semver'?pathToFileURL(semver).href:id,ctx)}})
const load=name=>import(pathToFileURL(join(mod,name+'.mjs')))
const [feed,upgrade,first,imp,redir,note]=await Promise.all(['portable-installer-feed','portable-migration-upgrade','first-run-migration-intent','portable-import','portable-migrated-redirect','migration-notice'].map(load))
hook.deregister()
const distribution='eduwork-chatecnu', local=process.env.LOCALAPPDATA
const intents=first.migrationIntentStore({localAppData:local,distribution})
const data=join(intents.directory,distribution)
const program=join(local,'Programs','EduWork',distribution)
const version='0.4.17-dev.20261210.1', bridge='0.4.16-dev.20261210.1'
const setting=await file(join(src,'resources/app/eduwork.desktop.json'))
const evidence=join(qa,'evidence')
const hash=async p=>{const h=createHash('sha256');for await(const c of createReadStream(p))h.update(c);return h.digest('hex')}
async function checkData(root,ws){
  const reg=(await file(join(root,'data/eduwork-chatecnu-electron/dsh/storages/workspace.json'))).tables.workspaces
  assert.equal(reg['qa-in'].path,ws);assert.ok(reg['qa-in'].sessionIds.includes(session.id));assert.equal(reg['qa-ex'].path,external)
  for(const [p,checksum] of Object.entries(files)) {
    const newFile=p===att?join(root,relative(src,p)):p.startsWith(internal+'\\')?join(ws,basename(p)):p
    assert.equal(await hash(newFile),checksum)
  }
  const logs=join(root,'data/eduwork-chatecnu-electron/dsh/sessions',imp.sessionProjectKey(ws),session.id,'session.v4.jsonl.zstd')
  const history=zstdDecompressSync(await fs.readFile(logs)).toString()
  assert.ok(history.includes(session.text));assert.ok(history.split('\n')[0].includes(JSON.stringify(ws).slice(1,-1)))
  const text=await fs.readFile(join(root,'config/eduwork.jsonc'),'utf8')
  assert.match(text,/"maxConcurrentRequests"\s*:\s*2/)
}
await checkData(src,internal)
if(process.argv[2]==='handoff'){
  assert.equal(intents.read(),null);assert.equal(await fs.stat(data).catch(()=>null),null)
  const receipt=await file(join(qa,'installer','installer-candidate-receipt.json'))
  assert.equal(receipt.coreCommit,'25bdd36908a7662e47181f3a232ef8e25b46bfae');assert.equal(receipt.version,version)
  const f=receipt.artifact
  assert.equal(f.file,'EduWork@ECNU-Setup-'+version+'-x64.exe')
  let p
  for(const e of await fs.readdir(join(qa,'installer'),{recursive:true}))if(basename(e)===f.file){assert.equal(p,undefined);p=join(qa,'installer',e)}
  assert.equal((await fs.stat(p)).size,f.bytes);assert.equal(await hash(p),f.sha256)
  assert.equal(receipt.distribution,distribution)
  assert.equal(setting.portableMigration,true)
  const publisher=(await file(join(src,'resources/product/resources/desktop/publisher-bootstrap.json'))).updates
  const source=feed.portableInstallerSource({settings:setting,bundled:setting.updates,effective:publisher,publisher})
  assert.equal(source?.provider,'static')
  const target={provider:source.provider,version,channel:'development',fileName:f.file,url:new URL(f.file,source.manifestBaseURL+'/development/').href,bytes:f.bytes,sha256:f.sha256}
  const base={enabled:true,userEnabled:true,policy:'development',state:'available',latestVersion:version}
  const offered={...base,portableMigration:target}
  let confirmation=false,handoff=false,quit=false
  const trace=[]
  const migration=upgrade.createPortableMigration({source,version:bridge,justUpdated:false,intents,
    preflight:()=>imp.inspectPortableSource({sourceRoot:src,distribution}),inspectTasks:async()=>[],stop:async()=>{},confirm:async()=>confirmation,
    reserve:async(_policy,approved)=>{assert.ok(approved(offered));return ()=>{}},
    download:(installer,options)=>feed.downloadPortableInstaller({installer,cache:join(intents.directory,distribution+'.portable-installers'),...options,fetch:async url=>{assert.equal(url.href,target.url);return new Response(Readable.toWeb(createReadStream(p)))}}),
    verify:feed.verifyPortableInstaller,cleanup:p=>fs.unlink(p),report:e=>{throw e},quit:()=>{quit=true},
    launch:async (installerPath,installer,intent)=>{await upgrade.launchPortableMigrationHelper({helper:join(src,'resources/update/EduWork-Updater.exe'),mode:'install',distribution,installerPath,installer,intentId:intent.id});handoff=true}})
  assert.ok(migration);assert.equal(migration.state(base),undefined);assert.equal(intents.read(),null)
  assert.equal(migration.state(offered).mode,'upgrade')
  const corrupt={...target,sha256:'0'.repeat(64)}
  await assert.rejects(feed.verifyPortableInstaller(p,corrupt));assert.equal(intents.read(),null)
  await migration.start('download',offered,()=>true)
  assert.equal(migration.state(offered).state,'ready')
  await migration.start('install',offered,()=>true)
  assert.equal(intents.read(),null);assert.equal(handoff,false)
  confirmation=true;await migration.start('install',offered,()=>true);assert.ok(handoff&&quit)
  trace.push('real bridge; no manifest authorization suppressed migration','explicit newer download, receipt and SHA verified','cancel kept portable data, consent invoked shipped native helper')
  await fs.writeFile(join(evidence,'handoff.json'),JSON.stringify({trace,intent:intents.read()?.id,asset:f,simulated:'feed transport, interactive consent and idle callbacks'},null,2))
}else if(process.argv[2]==='verify'){
  let receipt
  for(let i=0;i<120;i++){
    receipt=first.readPortableMigrationReceipt(data,{distribution,sourceRoot:src,strict:true})
    if(receipt&&!intents.read())break
    await delay(5000)
  }
  assert.ok(receipt,'Installed first start did not write a migration receipt');assert.equal(intents.read(),null)
  const metadata=await file(join(program,'resources/app/eduwork.desktop.json'))
  assert.equal(metadata.productVersion,version);assert.equal(metadata.dataLayout,'installed')
  const notice=await note.migrationNotice({dataLayout:'installed',distribution,programDir:program,dataDir:data,startupArgs:note.migrationNoticeRelaunchArgs([],receipt)})('migration-notice-status')
  assert.ok(notice.available&&notice.showOnStartup&&notice.legacyExists);assert.equal(notice.legacyDir,src)
  assert.equal(notice.programDir,program);assert.equal(notice.dataDir,data)
  const moved=notice.workspacesMoved.find(item=>item.id==='qa-in');assert.ok(moved)
  await checkData(data,moved.to);await checkData(src,internal)
  const gate=redir.portableRedirectGate({root:src,settings:setting,localAppData:local})
  assert.equal(gate.receipt.intentId,receipt.intentId)
  await fs.writeFile(join(evidence,'installed.json'),JSON.stringify({installedVersion:version,bridgeVersion:bridge,receipt:receipt.intentId,program,data,backup:src,sessionPreserved:true,attachmentPreserved:true,workspacesPreserved:true,settingsPreserved:true,oldEntryHasRedirectReceipt:true,notice:true},null,2))
}else throw Error('Expected handoff or verify')
