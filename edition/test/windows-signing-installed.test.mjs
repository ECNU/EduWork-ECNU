import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hasWindowsInstaller, outerTargets, setupFile, feedURL } from '../release/windows-signing/installed-id.mjs'
import { prepareInstalledProfile } from './installed-browser-profile.mjs'
import { checkInstalledInventory, nativeInputs } from '../release/windows-signing/native-inputs.mjs'
import { projectLayout, signedFeed } from '../release/windows-signing/installed-candidate.mjs'
import { validateInstalledFeed } from '../release/windows-signing/installed-validation.mjs'
import { fileIdentity } from '../release/windows-signing/operations.mjs'
import { writeJSON } from '../release/windows-signing/util.mjs'

const version='0.4.16-dev.20261213.1'
const distribution='eduwork-chatecnu'
const product='EduWork-ECNU'
const fixture=async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ew-layout-'))
  t.after(()=>rm(dir,{force:true,recursive:true}))
  return dir
}

test('stable and development keep both Windows targets from their respective rollout dates',async()=>{
  assert.deepEqual(outerTargets(product,version),['EduWork-ECNU-Setup.exe','EduWork@ECNU-Setup-0.4.16-dev.20261213.1-x64.exe'])
  const {signingTargets}=await import('../release/windows-signing/protocol.mjs')
  assert.deepEqual(signingTargets('0.4.16'),signingTargets(version))
  assert(!signingTargets(version).includes('window-frame.dll'))
  assert.deepEqual(signingTargets('0.5.0-dev.20261225.1').slice(-3),['Uninstall EduWork-Electron.exe','7za.exe','window-frame.dll'])
  assert.equal(signingTargets('0.5.0').filter(p=>p==='window-frame.dll').length,1)
  assert(!signingTargets('0.4.15').includes('Uninstall EduWork-Electron.exe'))
  for (const next of ['0.4.16','0.4.17','0.5.0','1.0.0','0.4.16-dev.20261213.2', '0.4.16-dev.20261215.1', '0.4.16-dev.20261215.2',
    '0.4.16-dev.20261217.1', '0.4.17-dev.20270101.10', '0.5.0-dev.20270301.1', '1.0.0-dev.20271201.1']) {
    assert.equal(hasWindowsInstaller(next),true,next)
    assert.deepEqual(outerTargets(product,next),['EduWork-ECNU-Setup.exe',setupFile(next)])
  }
  for (const v of ['0.4.16-dev.20261213.3', '0.4.16-dev.20261214.1', '0.4.15-dev.20261202.1',
    '0.4.15-dev.20261217.1', '0.4.15', '0.3.99', '0.4.016', '0.4.16+local', '0.4.16-rc.1', '0.4.16-dev.20261217.0',
    '0.4.16-dev.20261217.01', '0.4.16-dev.20261217.1+local', '0.4.16-dev.20270229.1', '0.4.16-dev.20261217.1/path',
    '0.04.16-dev.20261217.1', undefined, null, [version]]) {
    assert.equal(hasWindowsInstaller(v),false,String(v))
    assert.deepEqual(outerTargets(product,v),['EduWork-ECNU-Setup.exe'])
    assert.deepEqual(await validateInstalledFeed(null,{version:v}),[])
    await assert.rejects(validateInstalledFeed(null,{version:v,signedInstaller:{}}))
  }
})

test('a fresh installed browser smoke completes both first-run gates before launch',
  {skip:!process.env.EDUWORK_CORE_ROOT},async t=>{
  const output=await fixture(t),app=join(output,'app')
  const params={output,app,core:process.env.EDUWORK_CORE_ROOT}
  const file=join(app,'resources/app/eduwork.desktop.json')
  await writeJSON(file,{product:'../product',node:'../../EduWork-Electron.exe',nodeBin:'../runtime/bin',browser:'../runtime/EduWork-Browser.exe',distribution,dataLayout:'installed',configurationOwnership:'publisher'})
  const root=await prepareInstalledProfile(params)
  assert.equal(root,join(output,'data/data/eduwork-chatecnu-electron'))
  await writeFile(join(root,'browser/fixture'),'isolated',{flag:'wx'})
  await assert.rejects(prepareInstalledProfile(params),{code:'EEXIST'})
  assert.equal(await readFile(join(root,'browser/fixture'),'utf8'),'isolated')
  await writeFile(file,JSON.stringify({distribution,dataLayout:'portable'}))
  await assert.rejects(prepareInstalledProfile(params),/installed/)
})

test('installed inventory accepts only the exact remapping of signed runtime files', () => {
  const policy={thumbprint:'fixture'}, signed=[]
  const rows=[...nativeInputs.values()].map(({path,status,sha256})=>{
    if(status==='NotSigned') {
      sha256='b'.repeat(64)
      signed.push({path,sha256})
    }
    return {path:path.replace('resources/product/d/','resources/product/app.asar.unpacked/dsh/'),
      status:'Valid',thumbprint:policy.thumbprint,sha256}
  })
  checkInstalledInventory(rows,policy,signed)
  const one=rows.find(row=>row.path.includes('/app.asar.unpacked/dsh/'))
  assert.ok(one)
  for(const changes of [{status:'NotSigned'},{sha256:'0'.repeat(64)},
    {path:one.path.replace('app.asar.unpacked/dsh/','d/')},{path:one.path.replace('dsh/','other/')}]) {
    assert.throws(()=>checkInstalledInventory(rows.map(row=>row===one?{...row,...changes}:row),policy,signed))
  }
  assert.throws(()=>checkInstalledInventory([...rows,one],policy,signed))
})

test('Electron Node and the signed browser launcher survive installed projection',
  {skip:!process.env.EDUWORK_CORE_ROOT},async t=>{
  const root=await fixture(t),app=join(root,'portable'),target=join(root,'installed')
  const version='0.5.0-dev.20261226.1',meta={version,distribution,dshVersion:'0.2.2-rc.3'}
  const base={distribution,productName:'EduWork@ECNU',productVersion:version,configurationOwnership:'publisher',
    portableMigration:true,updateChannel:'publisher-bootstrap',node:'../../EduWork-Electron.exe',
    nodeBin:'../runtime/bin',browser:'../runtime/EduWork-Browser.exe'}
  await writeJSON(join(app,'resources/app/eduwork.desktop.json'),base)
  await writeJSON(join(app,'release.json'),{...meta,automaticUpdates:true,nodeRuntime:'electron'})
  await writeJSON(join(app,'resources/product/assembly.json'),meta)
  await mkdir(join(app,'resources/runtime/bin'),{recursive:true})
  const files=['EduWork-Electron.exe','resources/runtime/bin/node.cmd','resources/runtime/EduWork-Browser.exe']
  for (const path of files.slice(0,2)) await writeFile(join(app,path),path)
  await assert.rejects(projectLayout(app,target,meta),/EduWork-Browser/)
  await writeFile(join(app,files[2]),'launcher')
  await projectLayout(app,target,meta)
  const config=JSON.parse(await readFile(join(target,'resources/app/eduwork.desktop.json'),'utf8'))
  for (const key of ['node','nodeBin','browser']) assert.equal(config[key],base[key])
  for (const path of files) assert.deepEqual(await fileIdentity(join(target,path)),await fileIdentity(join(app,path)))
  await writeFile(join(app,'resources/runtime/node.exe'),'unexpected')
  await assert.rejects(projectLayout(app,join(root,'blocked'),meta),/standalone/)
})

for (const [version,policy,metadata] of [
  ['0.4.16','stable','latest.yml'],['0.4.16-dev.20261217.1','development','dev.yml']
]) {
test(policy+' installed projection preserves native and bootstrap files without portability flags or transition launchers',
  {skip:!process.env.EDUWORK_CORE_ROOT},async t=>{
  const root=await fixture(t),app=join(root,'portable'),target=join(root,'installed')
  const meta={version,distribution}
  const base={distribution,productName:'EduWork@ECNU',productVersion:version,configurationOwnership:'publisher',
    portableMigration:true,updateChannel:'publisher-bootstrap'}
  await writeJSON(join(app,'resources/app/eduwork.desktop.json'),base)
  await writeJSON(join(app,'release.json'),{...meta,automaticUpdates:true,dshVersion:'0.2.2-rc.3'})
  await writeJSON(join(app,'resources/product/assembly.json'),{...meta,dshVersion:'0.2.2-rc.3'})
  await writeJSON(join(app,'RELEASE-MANIFEST.json'),{version,files:[]})
  for(const file of ['ChatECNU-Work.exe','EduWork.exe','EduWork-Electron.exe','resources/test.node','resources/app/package.json']){
    await writeFile(join(app,file),'fixture')
  }
  await projectLayout(app,target,meta)
  const json=async file=>JSON.parse(await readFile(join(target,file),'utf8'))
  const cfg=await json('resources/app/eduwork.desktop.json')
  assert.equal(cfg.dataLayout,'installed')
  assert.equal(cfg.portableMigration,undefined)
  assert.deepEqual(cfg.updates,{provider:'generic',url:feedURL,useMultipleRangeRequest:false,defaultPolicy:policy})
  assert.equal((await json('resources/app/package.json')).version,version)
  const files=(await json('RELEASE-MANIFEST.json')).files
  for(const path of ['EduWork.exe','ChatECNU-Work.exe']) assert(!files.some(f=>f.path===path))
  for(const path of ['EduWork-Electron.exe','resources/test.node']) {
    assert.deepEqual(files.find(f=>f.path===path),{path,...await fileIdentity(join(app,path))})
  }
  await assert.rejects(projectLayout(app,join(root,'mismatch'),{...meta,version:'0.4.17'}))
  await mkdir(join(app,'data'))
  await assert.rejects(projectLayout(app,join(root,'blocked'),meta))
})

test(policy+' metadata and block map describe only the final executable bytes',
  {skip:process.env.EDUWORK_TEST_INSTALLED_FEED!=='true'},async t=>{
  const root=await fixture(t),publish=join(root,'out')
  const name=setupFile(version),executable=join(root,name)
  await mkdir(publish)
  await writeFile(executable,Buffer.alloc(256*1024,1))
  const binary={path:name,...await fileIdentity(executable)}
  const result=await signedFeed({executable,version,publish})
  assert.equal(result.channel,metadata.split('.')[0])
  assert.equal(result.files[2].name,metadata)
  const receipt={version,signing:{files:[binary,{path:'Uninstall EduWork-Electron.exe',sha256:'test-hash'}]},signedInstaller:{...result,installation:{
    files:123,uninstallerSHA256:'test-hash',installedLaunch:'passed',uninstall:'passed'}}}
  assert.deepEqual(await validateInstalledFeed(publish,receipt),result.files)
  const wrong=policy==='stable'?'dev':'latest'
  const invalid=structuredClone(receipt)
  invalid.signedInstaller.files[2].name=wrong+'.yml'
  await assert.rejects(validateInstalledFeed(publish,invalid))
  await assert.rejects(validateInstalledFeed(publish,{...receipt,signedInstaller:{...receipt.signedInstaller,channel:wrong}}))
  await assert.rejects(readFile(join(publish,wrong+'.yml')),{code:'ENOENT'})
  await writeFile(join(publish,name),Buffer.alloc(256*1024,2))
  await assert.rejects(validateInstalledFeed(publish,receipt))
  await writeFile(join(publish,name),Buffer.alloc(256*1024,1))
  const yaml=join(publish,metadata)
  await writeFile(yaml,(await readFile(yaml,'utf8')).replace(name,'unrelated.exe'))
  await assert.rejects(validateInstalledFeed(publish,receipt))
})


}

test('NSIS captures the pinned UI build and reuses only the reviewed frame helper',async t=>{
  const {default:hook}=await import('../release/windows-signing/nsis-uninstaller.cjs')
  const root=await fixture(t)
  const staging=join(root,'installer-project','.nsis-directory-installer')
  const build=join(root,'installer-project','installer-ui')
  const dll=join(staging,'window-frame.dll'),approved=join(root,'window-frame.dll')
  await mkdir(staging,{recursive:true})
  await mkdir(build)
  const before={...process.env}
  t.after(()=>{for(const key of ['EW_NSIS_EXE','EW_NSIS_STAGE','EW_NSIS_UNINSTALLER','EW_NSIS_FRAME_SHA256']){
    if(before[key]===undefined)delete process.env[key]
    else process.env[key]=before[key]
  }})
  Object.assign(process.env,{EW_NSIS_EXE:join(root,'artifacts',setupFile('0.5.0')),
    EW_NSIS_UNINSTALLER:join(root,'Uninstall EduWork-Electron.exe'),EW_NSIS_STAGE:'capture'})
  const call=()=>hook({path:dll,hash:'sha256'})
  await writeFile(join(build,'window-frame.dll'),'compiled')
  await writeFile(dll,'other')
  await assert.rejects(call(),/Unexpected installer UI helper/)
  await assert.rejects(hook({path:approved,hash:'sha256'}))
  await writeFile(dll,'compiled')
  await call()
  assert.equal(await readFile(approved,'utf8'),'compiled')
  await assert.rejects(call())
  await writeFile(dll,'rebuilt')
  await writeFile(approved,'accepted fixture')
  process.env.EW_NSIS_STAGE='embed'
  process.env.EW_NSIS_FRAME_SHA256='0'.repeat(64)
  await assert.rejects(call())
  assert.equal(await readFile(dll,'utf8'),'rebuilt')
  process.env.EW_NSIS_FRAME_SHA256=(await fileIdentity(approved)).sha256
  await call()
  assert.equal(await readFile(dll,'utf8'),'accepted fixture')
  assert.equal(await readFile(approved+'.embed','utf8'),'ok')
})

test('NSIS keeps the reviewed uninstaller separate from the portable release',async t=>{
  const { default: sign } = await import('../release/windows-signing/nsis-uninstaller.cjs')
  const dir=await fixture(t)
  const installer=join(dir,'artifacts',setupFile(version))
  await mkdir(join(dir,'artifacts'))
  const generated=installer.slice(0,-3)+'__uninstaller.exe'
  const file=join(dir,'Uninstall EduWork-Electron.exe')
  const before={...process.env}
  t.after(()=>{for(const key of ['EW_NSIS_EXE','EW_NSIS_STAGE','EW_NSIS_UNINSTALLER']){
    if(before[key]===undefined)delete process.env[key]
    else process.env[key]=before[key]
  }})
  Object.assign(process.env,{EW_NSIS_EXE:installer,EW_NSIS_UNINSTALLER:file,EW_NSIS_STAGE:'capture'})
  const staging=join(dir,'installer-project','.nsis-directory-installer')
  await mkdir(staging,{recursive:true})
  const tool=join(staging,'7za.exe')
  await writeFile(tool,'wrong tool')
  await assert.rejects(sign({path:tool,hash:'sha256'}),/Unexpected 7za input/)
  await assert.rejects(sign({path:join(dir,'artifacts','7za.exe'),hash:'sha256'}))
  await writeFile(generated,'uninstaller fixture')
  await sign({path:generated,hash:'sha256'})
  assert.equal(await readFile(file,'utf8'),'uninstaller fixture')
  await assert.rejects(sign({path:join(dir,'other.exe'),hash:'sha256'}))
  await assert.rejects(sign({path:generated,hash:'sha1'}))
  await assert.rejects(sign({path:generated,hash:'sha256'}))
  await writeFile(file,'second round fixture')
  await writeFile(installer,'installer fixture')
  process.env.EW_NSIS_STAGE='embed'
  await sign({path:generated,hash:'sha256'})
  await sign({path:installer,hash:'sha256'})
  assert.equal(await readFile(generated,'utf8'),'second round fixture')
  assert.equal(await readFile(installer,'utf8'),'installer fixture')
})


test('a new dev defaults to ZIP updates and voluntary same-version migration',async()=>{
  const version='0.4.16-dev.20261217.1'
  const { pilotPlan }=await import('../release/installer-feed.mjs')
  const base='https://ecnunic-data-cdn.oss-cn-shanghai.aliyuncs.com/chatecnu-work/releases-bridge/development/'
  const portable={version,distribution,channel:'development',target:'windows-amd64',artifacts:[{fileName:'portable.zip'}]}
  const assets=[setupFile(version),setupFile(version)+'.blockmap','dev.yml'].map((name,i)=>({name,bytes:i+1,sha256:'a'.repeat(64)}))
  const {manifest,plan}=pilotPlan(portable,version,assets,base+version+'/')
  assert.equal(plan.immutable[0].url,base+setupFile(version))
  assert.equal(plan.installedPointer.url,feedURL+'/dev.yml')
  assert.deepEqual(manifest.artifacts,portable.artifacts)
  assert.equal(manifest.portableMigration,undefined)
  assert.equal(manifest.portableMigrationSameVersion.fileName,setupFile(version))
  assert.equal(portable.portableMigrationSameVersion,undefined)
  for(const mutation of [{channel:'stable'},{portableMigration:{}},{portableMigrationSameVersion:{}},{version:'0.4.15'}]){
    assert.throws(()=>pilotPlan({...portable,...mutation},version,assets,base+version+'/'))
  }
  assert.throws(()=>pilotPlan(portable,version,assets,'https://example.org/development/'+version+'/'))
})

for (const [version,channel,metadata] of [
  ['0.4.16','stable','latest.yml'],['0.4.16-dev.20261217.1','development','dev.yml']
]) test(channel+' upgrade requires an exact version and confirmation; neither channel may cross over',async()=>{
  const other=channel==='stable'?'development':'stable'
  const { pilotPlan }=await import('../release/installer-feed.mjs')
  const name=setupFile(version)
  const base=new URL(feedURL).origin+'/chatecnu-work/releases-bridge/'+channel+'/'+version+'/'
  const portable={version,distribution,channel,target:'windows-amd64',
    artifacts:[{fileName:'portable.zip',deltas:[{fileName:'patch.zip'}]}]}
  const assets=[name,name+'.blockmap',metadata].map((name,i)=>({name,bytes:i+1,sha256:'a'.repeat(64)}))
  const same=pilotPlan(portable,version,assets,base)
  const opt={version,installerInclude:'!macro customInit\r\n  !insertmacro EduWorkConfirmPortableMigration\r\n!macroend'}
  const direct=pilotPlan(portable,version,assets,base,opt)
  assert.deepEqual(direct.manifest,{...portable,portableMigration:same.manifest.portableMigrationSameVersion})
  assert(!('portableMigrationSameVersion' in direct.manifest))
  assert.deepEqual(direct.plan,same.plan)
  assert.equal(direct.plan.channel,channel)
  assert.equal(direct.plan.installedPointer.url,feedURL+'/'+metadata)
  assert.equal(direct.plan.immutable[0].url,base.replace(version+'/','')+name)
  assert.throws(()=>pilotPlan(portable,version,assets,base.replace(channel,other),opt))
  const wrong=structuredClone(assets)
  wrong[2].name=metadata==='latest.yml'?'dev.yml':'latest.yml'
  assert.throws(()=>pilotPlan(portable,version,wrong,base,opt))
  assert.deepEqual(pilotPlan(portable,version,assets,base),same)
  assert.throws(()=>pilotPlan(portable,version,assets,base,{...opt,version:'latest'}),/exact release/)
  for(const installerInclude of ['','!macro EduWorkConfirmPortableMigration','!macro customInit\n; !insertmacro EduWorkConfirmPortableMigration','!macro customInstall\n  !insertmacro EduWorkConfirmPortableMigration']){
    assert.throws(()=>pilotPlan(portable,version,assets,base,{...opt,installerInclude}),/confirmation/)
  }
  for(const change of [{channel:other},{target:'macos-arm64'},{portableMigrationSameVersion:null},{portableMigration:{}}]){
    assert.throws(()=>pilotPlan({...portable,...change},version,assets,base,opt))
  }
})

test('only the four locked unsigned DLLs with absent certificate tables allow preparation',async t=>{
  const {nativeInputs}=await import('../release/windows-signing/native-inputs.mjs')
  const {prepareDigestInput,verifyDigestImage}=await import('../release/windows-signing/native-signing-input.mjs')
  const rows=[...nativeInputs.values()].filter(x=>x.absentCertificateTable)
  assert.deepEqual(rows.map(x=>x.path.split('/').at(-1)),['msvcr100.dll','zlib1.dll','tcl86t.dll','tk86t.dll'])
  const file=join(await fixture(t),'foreign.dll')
  await writeFile(file,'unchanged')
  for(const {path,status,absentCertificateTable:record} of rows){
    assert.equal(status,'NotSigned')
    assert.match(record.preparedSHA256,/^[a-f0-9]{64}$/)
    await assert.rejects(prepareDigestInput(path,file),/Unexpected DLL source/)
    await assert.rejects(verifyDigestImage(path,file))
  }
  await prepareDigestInput('resources/runtime/node.exe',file)
  assert.equal(await readFile(file,'utf8'),'unchanged')
})

test('capture inputs remain bound to the unsigned shell across both Windows layouts', async () => {
  const { frameTargets, validateFrameInputs } = await import('../release/windows-signing/frame-inputs.mjs')
  const { signingTargets } = await import('../release/windows-signing/protocol.mjs')
  const { checkInventory } = await import('../release/windows-signing/native-inputs.mjs')
  const prior = signingTargets('0.5.1'), added = frameTargets('0.5.2')
  assert.equal(prior.length, 130)
  assert.equal(added.length, 4)
  assert.deepEqual(signingTargets('0.5.2').filter(p => !prior.includes(p)), added)
  const keys = ['shared-texture-hop', 'shared-texture-ingress', 'frame-forwarding', 'dsh-app-cast-helper',
    'frame-forwarding.LICENSE', 'node-api-headers.LICENSE', 'win-delay-load.LICENSE']
  const frame = { platform: 'win32-x64', sdk: '0.2.5', commit: '42235f1263a2e7bd2e07617d27f498dcbb77a261',
    inputsSHA256: 'f25605af027580a37ac341101457f3730e8e8464ac2218d1c1cda68a80f83321',
    hashes: Object.fromEntries(keys.map((key,i) => [key, String(i).repeat(64)])) }
  const policy = { thumbprint: 'publisher' }
  const source = added.map((path,i) => ({path,status:'NotSigned',sha256:frame.hashes[keys[i]]}))
  const all = [...source,...nativeInputs.values()]
  checkInventory(all,'source',policy,[],frame)
  for (const key of ['sdk','commit','platform','inputsSHA256']) assert.throws(() => validateFrameInputs({...frame,[key]:'bad'}))
  assert.throws(() => checkInventory(all,'source',policy))
  assert.throws(() => checkInventory(all.slice(1),'source',policy,[],frame))
  assert.throws(() => checkInventory([...all,all[0]],'source',policy,[],frame))
  const signed = all.filter(row => row.status==='NotSigned').map(row =>
    ({path:row.path,sha256:'c'.repeat(64),originalSHA256:row.sha256,status:'Valid',thumbprint:policy.thumbprint}))
  const portable = [...signed,...all.filter(row => row.status==='Valid')]
  const installed = portable.map(row => ({...row,path:row.path.replace('resources/product/d/','resources/product/app.asar.unpacked/dsh/')}))
  checkInventory(portable,'delivered',policy,signed,frame)
  checkInstalledInventory(installed,policy,signed,frame)
  assert.throws(() => checkInstalledInventory([...installed,portable[3]],policy,signed,frame))
  for (let i=0; i<4; i++) {
    const change = (rows,delta) => rows.map((row,index)=>index===i?{...row,...delta}:row)
    assert.throws(() => checkInventory(change(all,{sha256:'e'.repeat(64)}),'source',policy,[],frame))
    for (const delta of [{thumbprint:'other'},{status:'NotSigned'},{sha256:'e'.repeat(64)}])
      assert.throws(() => checkInstalledInventory(change(installed,delta),policy,signed,frame))
    assert.throws(() => checkInstalledInventory(installed,policy,change(signed,{originalSHA256:'e'.repeat(64)}),frame))
  }
})
