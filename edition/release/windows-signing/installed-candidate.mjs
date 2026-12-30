// Derive the installed layout from the exact portable file set. Inner PE
// files are reused byte for byte. Only the installer UI is built separately.
import assert from 'node:assert/strict'
import { join, basename, resolve, dirname } from 'node:path'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile, copyFile, lstat, cp, access } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { feedURL, setupFile, installerPolicy, uninstaller, installerTool, installerFrame, nsisInputs, usesBrowserLauncher } from './installed-id.mjs'
import { coreModule, coreRoot, editionRoot } from './core.mjs'
import { run, runNode, writeJSON, sha256File } from './util.mjs'
import { fileIdentity } from './operations.mjs'

const json = async file => JSON.parse(await readFile(file,'utf8'))
const layoutFiles = ['README.txt','RELEASE-MANIFEST.json','resources/app/package.json','resources/app/eduwork.desktop.json']
const legacy = ['EduWork.exe','ChatECNU-Work.exe']
const distribution='eduwork-chatecnu'
const hosted = () => {
  assert.equal(process.platform,'win32')
  assert.equal(process.env.GITHUB_ACTIONS,'true')
  assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
  assert.equal(process.env.GITHUB_REPOSITORY,'ECNU/EduWork-ECNU')
  assert.equal(process.env.GITHUB_EVENT_NAME,'workflow_dispatch')
}

export async function projectLayout(portable, candidate, receipt, upstream) {
  const {installedUpdateFeed, installedUpdateYAML, desktopAppPackage, finalizeWindowsInstalledLayout} =
    await coreModule('dsh-electron/scripts/assemble-windows.mjs')
  const {version}=receipt
  const app=await json(join(portable,'resources/app/eduwork.desktop.json'))
  const release=await json(join(portable,'release.json'))
  const policy=installerPolicy(version)
  assert(policy)
  assert.equal(release.version,version)
  assert.equal(receipt.distribution,distribution)
  assert.equal(app.productVersion,version)
  assert.equal(app.distribution,distribution)
  assert.equal(app.productName,'EduWork@ECNU')
  assert.equal(app.portableMigration,true)
  assert.equal(app.dataLayout,undefined)
  assert.equal(app.updateChannel,'publisher-bootstrap')
  assert.equal(app.configurationOwnership,'publisher')
  assert.equal(app.sourceAlpha,undefined)
  assert.equal(release.automaticUpdates,true)
  if (usesBrowserLauncher(version)) {
    assert.equal(release.nodeRuntime,'electron')
    const {assertWindowsRuntimeLayout}=await coreModule('scripts/lib/node-runtime-contract.mjs')
    await assertWindowsRuntimeLayout({desktop:portable,resources:join(portable,'resources'),
      appRoot:join(portable,'resources/app'),desktopConfig:app,mode:'electron'})
  }
  const omitted=new Set([...legacy,...layoutFiles].map(path=>resolve(portable,path)))
  await cp(portable,candidate,{recursive:true,force:false,errorOnExist:true,
    filter:async file=>{
      assert(!(await lstat(file)).isSymbolicLink())
      assert(!['data','evidence'].some(p=>file===join(portable,p)))
      return !omitted.has(file)
    }})
  const feed=installedUpdateFeed({provider:'generic',url:feedURL})
  assert.equal(feed.useMultipleRangeRequest,false)
  const updateConfig=installedUpdateYAML(feed,distribution)
  assert.match(updateConfig,/^useMultipleRangeRequest: false$/m)
  await writeFile(join(candidate,'resources/app-update.yml'),updateConfig,{flag:'wx'})
  delete app.portableMigration
  app.dataLayout='installed'
  // Same routing flag used by core assembleWindows for installed generic feeds.
  app.updateChannel='github'
  app.updates={...feed,defaultPolicy:policy.releaseChannel}
  await writeJSON(join(candidate,'resources/app/eduwork.desktop.json'),app)
  await writeJSON(join(candidate,'resources/app/package.json'),desktopAppPackage({identity:release,version,dataLayout:'installed'}))
  await writeFile(join(candidate,'README.txt'),['EduWork@ECNU '+version,'Run EduWork-Electron.exe. Data: %LOCALAPPDATA%\\EduWork\\'+distribution,''].join('\r\n'),{flag:'wx'})
  await finalizeWindowsInstalledLayout({output:candidate,upstream,version,distribution})
  return candidate
}

export async function buildInstalled({portable,receipt,work,destination,uninstallerFile,upstream}) {
  hosted()
  assert(upstream,'Installer UI requires the core-pinned DSH checkout')
  const {version,coreCommit}=receipt
  await mkdir(work)
  const candidate=await projectLayout(portable,join(work,'app'),receipt,upstream)
  const installedReceipt=join(work,'installed.json')
  await writeJSON(installedReceipt,{schemaVersion:1,kind:'eduwork-windows-installed-candidate',
    version,coreCommit,distribution,checks:{installedAssembly:'passed'}})
  const {packWindowsInstaller}=await coreModule('scripts/pack-windows-installer.mjs')
  const builder=join(coreRoot(),'scripts/electron-builder/node_modules/electron-builder/cli.js')
  const output=join(work,'package')
  const stage=destination?'embed':'capture'
  assert.equal(basename(uninstallerFile),uninstaller)
  const toolInput=join(dirname(uninstallerFile),installerTool)
  const frameInput=join(dirname(uninstallerFile),installerFrame)
  const inputs=nsisInputs(version)
  const runBuilder=async(command,args,options)=>{
    const config=join(options.cwd,'electron-builder.json')
    const project=await json(config)
    assert.equal(project.win.signtoolOptions,undefined)
    project.win.signtoolOptions={sign:join(editionRoot,'edition/release/windows-signing/nsis-uninstaller.cjs'),signingHashAlgorithms:['sha256']}
    await writeFile(config,JSON.stringify(project,null,2)+'\n')
    const builderEnv={...process.env,...options.env}
    for(const key of ['GITHUB_TOKEN','GH_TOKEN','SIGNING_RESPONSE']) delete builderEnv[key]
    await run(command,args,{...options,env:{...builderEnv,
      EW_NSIS_TOOL_SHA256:destination?await sha256File(toolInput):'',
      EW_NSIS_FRAME_SHA256:destination && inputs.includes(installerFrame)?await sha256File(frameInput):'',
      EW_NSIS_EXE:join(output,'artifacts',setupFile(version)),
      EW_NSIS_UNINSTALLER:uninstallerFile,EW_NSIS_STAGE:stage}})
    for(const name of inputs) assert.equal(await readFile(join(dirname(uninstallerFile),name+'.'+stage),'utf8'),'ok')
  }
  const result=await packWindowsInstaller({runBuilder,candidate,output,installedReceipt,upstream,electronBuilderCli:builder,
    icon:join(coreRoot(),'assets/eduwork/icon.ico')})
  assert.equal(result.artifact.file,setupFile(version))
  const path=join(output,'artifacts',result.artifact.file)
  assert.equal(await sha256File(path),result.artifact.sha256)
  if(destination)await copyFile(path,join(destination,setupFile(version)),1)
  return {path,candidate}
}

export async function exerciseInstaller({executable,candidate,work,uninstallerFile}){
  hosted()
  const {installedUninstallerName,verifyInstalledPayload}=await coreModule('scripts/lib/installed-payload-verify.mjs')
  const installDir=join(process.env.LOCALAPPDATA,'Programs','EduWork',distribution)
  const absent=()=>access(installDir).then(()=>assert.fail('Expected empty installation target'),e=>assert.equal(e.code,'ENOENT'))
  const install=file=>run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    '$p=Start-Process -WindowStyle Hidden -FilePath $env:EDUWORK_INSTALL_TEST_FILE -ArgumentList @("/S","/currentuser") -PassThru -Wait -ErrorAction Stop;exit $p.ExitCode'],
    {env:{...process.env,EDUWORK_INSTALL_TEST_FILE:file}})
  await absent()
  await install(executable)
  assert.equal(installedUninstallerName,uninstaller)
  assert.deepEqual(await fileIdentity(join(installDir,uninstaller)),await fileIdentity(uninstallerFile))
  const result=await verifyInstalledPayload({source:candidate,installDir})
  await mkdir(work)
  await runNode(join(editionRoot,'edition/test/accept-browser-desktop.mjs'),['--core',coreRoot(),'--candidate',work,'--installed'])
  await install(join(installDir,installedUninstallerName))
  await absent()
  return {...result,uninstallerSHA256:await sha256File(uninstallerFile),installedLaunch:'passed',uninstall:'passed'}
}

// Recreate both update artifacts from the timestamped bytes, never from
// electron-builder's unsigned installer or a metadata file from another channel.
export async function signedFeed({executable,version,publish}) {
  const file=setupFile(version)
  const policy=installerPolicy(version)
  assert(policy)
  assert.equal(basename(executable),file)
  const installer=join(publish,file)
  await copyFile(executable,installer,1)
  const require=createRequire(join(coreRoot(),'scripts/electron-builder/package.json'))
  const {buildBlockMap}=require('./node_modules/app-builder-lib/out/targets/blockmap/blockmap.js')
  const blockmap=installer+'.blockmap'
  const {size,sha512}=await buildBlockMap(installer,'gzip',blockmap)
  assert.equal(size,(await lstat(installer)).size)
  const hash=createHash('sha512')
  for await (const chunk of createReadStream(installer)) hash.update(chunk)
  assert.equal(sha512,hash.digest('base64'))
  const meta={version,files:[{url:file,size,sha512}],path:file,sha512,releaseDate:new Date().toISOString()}
  const yaml=require('js-yaml')
  const channel=join(publish,policy.metadata)
  // JSON is also valid YAML. The isolated publisher can recheck the complete
  // metadata without installing electron-builder or loading the application.
  await writeJSON(channel,meta)
  assert.deepEqual(yaml.load(await readFile(channel,'utf8')),meta)
  const files=[]
  for(const path of [installer,blockmap,channel]){
    const descriptor={name:basename(path),...await fileIdentity(path)}
    files.push(descriptor)
    await writeFile(path+'.sha256',descriptor.sha256+'  '+descriptor.name+'\n',{flag:'wx'})
  }
  return {version,feedURL,channel:policy.channel,files}
}
