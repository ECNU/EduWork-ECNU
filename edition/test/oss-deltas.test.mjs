import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,createHash} from 'node:crypto'
import {mkdtemp,mkdir,rm,readFile,writeFile,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {coreModules,releasePlan,prepareDeltas,generatePatch,windowsManifest,macSigningReceipt,repository,product} from '../release/oss-deltas.mjs'
import {prepareFeedInputs} from '../release/oss-feed-inputs.mjs'
const core=resolve(process.env.EDUWORK_CORE_ROOT),m=await coreModules(core)
const from='0.4.5',version='0.4.6',preview='0.4.6-dev.20261017.1',hash=b=>createHash('sha256').update(b).digest('hex')
function release(v,bytes=Buffer.from(v),platform='windows'){
 const name=`${product}-${v}-${platform==='windows'?'windows-x64':platform==='macos'?'macos-arm64':'macos-x64'}-electron.zip`
 return {tag_name:'v'+v,draft:false,prerelease:v.includes('-'),published_at:'2026-10-17T00:00:00Z',html_url:`https://github.com/${repository}/releases/tag/v${v}`,assets:[{name,size:bytes.length,digest:'sha256:'+hash(bytes),browser_download_url:`https://github.com/${repository}/releases/download/v${v}/${name}`}]}
}
const plan=releases=>releasePlan(releases,{version,platform:'windows',...m})
test('installed preview sees stable when newer and retains a newer approved preview',async()=>{
 const {installedPromotion}=await import('../release/installer-feed.mjs')
 const choose=(v,development,stable='0.4.16')=>installedPromotion(v,{stable,development},m.compareVersions)
 assert.deepEqual(choose('0.5.0','0.5.0-dev.20261228.1'),['latest.yml','dev.yml'])
 assert.deepEqual(choose('0.5.0','0.5.1-dev.20261229.1'),['latest.yml'])
 assert.deepEqual(choose('0.5.0-dev.20261228.1','0.4.16'),['dev.yml'])
 assert.throws(()=>choose('0.5.0-dev.20261228.1','0.5.0','0.5.0'))
 assert.throws(()=>choose('0.4.16','0.5.0','0.5.0'))
 assert.throws(()=>choose('0.5.0','unexpected'))
})
test('only the preceding published stable release of this architecture is eligible',()=>{
 for(const platform of ['windows','macos','macos-x64']){
  const make=v=>release(v,undefined,platform)
  const list=[make('0.4.14'),make('0.5.0-dev.20261228.1'),make('0.4.16'),make('0.5.0'),
   {...make('0.4.17'),draft:true},{...make('0.4.18'),published_at:null},make('0.4.19-dev.20261227.1')]
  const stable=releasePlan(list,{version:'latest',platform,...m})
  assert.equal(stable.channel,'stable');assert.deepEqual(stable.bases.map(b=>b.version),['0.4.16'])
  assert.equal(stable.bases[0].archive.name,list[2].assets[0].name)
  assert.deepEqual(releasePlan(list,{version:'0.5.0-dev.20261228.1',platform,...m}).bases,[])
  assert.throws(()=>releasePlan([...list,make('0.4.16')],{version:'latest',platform,...m}),/Ambiguous/)
  list[2].assets=[]
  assert.throws(()=>releasePlan(list,{version:'latest',platform,...m}),/Missing/)
 }
 assert.throws(()=>plan([{...release(version),prerelease:true}]))
 assert.deepEqual(plan([release(version)]).bases,[])
})
test('foreign or unhashed archive cannot become a trusted OSS delta input',()=>{
 const target=release(version);target.assets[0].browser_download_url=target.assets[0].browser_download_url.replace('EduWork-ECNU/releases','EduWork/releases')
 assert.throws(()=>plan([target]),/same edition/)
 const base=release(from);delete base.assets[0].digest;assert.throws(()=>plan([release(version),base]),/digest/)
})
async function fixture(t,targetVersion=version){
 const root=await mkdtemp(join(tmpdir(),'ecnu-oss-delta-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const cache=join(root,'cache');await mkdir(cache);const runtime=randomBytes(128*1024),releases=[]
 for(const [v,text]of [[from,'old'],[targetVersion,'new']]){
  const files={'EduWork-Electron.exe':runtime,'resources/app.js':Buffer.from(text),'config/eduwork.jsonc':Buffer.from('{}')}
  const manifest=Buffer.from(JSON.stringify({schemaVersion:1,version:v,launcherVersion:v,flavor:'offline',files:Object.entries(files).map(([path,b])=>({path,bytes:b.length,sha256:hash(b)}))}))
  const name=release(v).assets[0].name,zip=await m.ZipWriter.create(join(cache,name));await zip.addEntry(product+'/RELEASE-MANIFEST.json',manifest)
  for(const [path,b]of Object.entries(files))await zip.addEntry(product+'/'+path,b)
  await zip.close();releases.push(release(v,await readFile(join(cache,name))))
 }
 return {root,cache,releases}
}
test('preview verifies the target without downloading a base and keeps only the full update',async t=>{
 const f=await fixture(t,preview),output=join(f.root,'preview')
 await rm(join(f.cache,f.releases[0].assets[0].name))
 const result=await prepareDeltas({core,...f,version:preview,platform:'windows',output})
 assert.equal(result.website,undefined)
 assert.deepEqual(result.files,[]);assert.equal(result.nativeReconstruction,null)
 assert.equal(result.strategy,'full-only')
 const full={version:preview,channel:'development',distribution:'eduwork-chatecnu',target:'windows-amd64',artifacts:[{shell:'electron',fileName:result.target.archive.name,bytes:result.target.archive.bytes,sha256:result.target.archive.sha256,deltas:[{}]}]}
 const updated=windowsManifest(full,result,'https://example.org/development/'+preview+'/')
 assert.deepEqual(updated.artifacts[0].deltas,[])
 assert.equal(updated.artifacts[0].sha256,full.artifacts[0].sha256)
})
function addInstaller(target){
 const name=`${product}-${version}-windows-x64-setup.zip`
 target.assets.push({name,size:123,digest:'sha256:'+hash('synthetic installer'),browser_download_url:`https://github.com/${repository}/releases/download/v${version}/${name}`})
}
test('actual stable delta builder and manifest keep the full fallback',async t=>{
 const f=await fixture(t),output=join(f.root,'delta')
 addInstaller(f.releases[1])
 const result=await prepareDeltas({core,...f,version,platform:'windows',output})
 assert.equal(result.strategy,'previous-stable')
 assert.equal(result.deltas.length,1);assert.equal(result.deltas[0].from,from)
 const full={version,channel:'stable',distribution:'eduwork-chatecnu',target:'windows-amd64',artifacts:[{shell:'electron',flavor:'offline',fileName:result.target.archive.name,bytes:result.target.archive.bytes,sha256:result.target.archive.sha256,url:result.target.archive.url}]}
 const before=structuredClone(full),updated=windowsManifest(full,result,'https://example.org/stable/'+version+'/')
 assert.deepEqual(full,before,'Never rewrite the GitHub manifest')
 assert.equal(updated.artifacts[0].bytes,full.artifacts[0].bytes);assert.equal(updated.artifacts[0].deltas[0].fromVersion,from)
 assert.match(updated.artifacts[0].deltas[0].url,/\/stable\/0\.4\.6\//)
 const patch=await m.ZipReader.open(join(output,result.deltas[0].name))
 assert.ok(!patch.entries.some(e=>e.name.endsWith('/EduWork-Electron.exe')))
 assert.ok(patch.entries.some(e=>e.name.endsWith('/resources/app.js')))
 assert.throws(()=>windowsManifest({...full,channel:'development'},result,'https://example.org/stable/'))
 assert.throws(()=>windowsManifest(full,result,'http://example.org/'))
 const fullReceipt=join(f.root,'full-receipt.json'),fullManifest=join(f.root,'full-manifest.json')
 await writeFile(fullReceipt,JSON.stringify({passed:true,edition:product,coreCommit:m.coreCommit,version,asset:result.target.archive}))
 await writeFile(fullManifest,JSON.stringify(full))
 const inputs={core,deltaDirectory:output,archiveDirectory:f.cache,fullReceipt,fullManifest,baseURL:'https://example.org/stable/'+version+'/'}
 const ready=await prepareFeedInputs({...inputs,output:join(f.root,'feed')})
 assert.equal(ready.verified,true)
 await assert.rejects(prepareFeedInputs({...inputs,directInstallVersion:version,output:join(f.root,'legacy')}),/dual-package/)
 await assert.rejects(prepareFeedInputs({...inputs,directInstallVersion:from,output:join(f.root,'mismatch')}),/exact release/)
 const injected=join(f.root,'injected.json')
 await writeFile(injected,JSON.stringify({...full,portableMigration:{}}))
 await assert.rejects(prepareFeedInputs({...inputs,fullManifest:injected,output:join(f.root,'injected')}),/Unexpected migration/)
 await assert.rejects(prepareFeedInputs({...inputs,baseURL:'https://example.org/development/'+version+'/',output:join(f.root,'bad-channel')}),/namespaces/)
 const wrong=structuredClone(result);wrong.deltas[0].sha256='f'.repeat(64)
 await writeFile(join(output,'delta-receipt.json'),JSON.stringify(wrong))
 await assert.rejects(prepareFeedInputs({...inputs,output:join(f.root,'wrong-descriptor')}))
 await writeFile(join(output,'delta-receipt.json'),JSON.stringify(result))
 await writeFile(join(output,result.deltas[0].name),'corrupt')
 await assert.rejects(prepareFeedInputs({...inputs,output:join(f.root,'corrupt-patch')}))
 await writeFile(join(f.cache,result.bases[0].archive.name),'corrupt')
 await assert.rejects(prepareDeltas({core,...f,version,platform:'windows',output:join(f.root,'corrupt-base')}))
 await writeFile(join(f.cache,result.target.archive.name),'corrupt')
 await assert.rejects(prepareDeltas({core,...f,version,platform:'windows',output:join(f.root,'corrupt-output')}))
})
test('stable delta preparation includes an installer pointer and records its hash',async t=>{
 const stable='0.4.6',f=await fixture(t,stable),target=f.releases.find(r=>r.tag_name==='v'+stable)
 addInstaller(target)
 const name=target.assets[1].name
 const output=join(f.root,'stable-delta')
 const result=await prepareDeltas({core,...f,version:stable,platform:'windows',output})
 const bytes=await readFile(join(output,'latest-windows-amd64.json')),pointer=JSON.parse(bytes)
 assert.equal(pointer.version,stable);assert.equal(pointer.artifacts[0].fileName,name)
 assert.deepEqual(result.website,{name:'latest-windows-amd64.json',bytes:bytes.length,sha256:hash(bytes)})
})

test('Mac signing uses a separate derived receipt and preserves CI provenance',()=>{
 const archive={name:`${product}-${version}-macos-arm64-electron.zip`,bytes:100,sha256:'a'.repeat(64)},full={passed:true,version,edition:product,asset:archive,editionCommit:'b'.repeat(40),deltas:[]}
 const receipt={kind:'eduwork-ecnu-oss-deltas',verified:true,platform:'macos',channel:'stable',version,target:{archive},bases:[{version:from,archive:{name:`${product}-${from}-macos-arm64-electron.zip`}}],deltas:[{from,name:`${product}-${version}-macos-arm64-electron-from-${from}.delta`,bytes:20,sha256:'c'.repeat(64)}]}
 const next=macSigningReceipt(full,receipt);assert.equal(next.ossDerived,true);assert.equal(full.deltas.length,0);assert.equal(next.editionCommit,full.editionCommit);assert.equal(next.deltas.length,1)
 assert.throws(()=>macSigningReceipt({...full,asset:{...archive,sha256:'d'.repeat(64)}},receipt))
 assert.throws(()=>macSigningReceipt(full,{...receipt,platform:'macos-x64'}))
 assert.throws(()=>macSigningReceipt(full,{...receipt,bases:[...receipt.bases,...receipt.bases]}))
 assert.throws(()=>macSigningReceipt(full,{...receipt,bases:[{version:preview}]}))
 const intel=JSON.parse(JSON.stringify(receipt).replaceAll('macos-arm64','macos-x64'))
 intel.platform='macos-x64'
 assert.deepEqual(macSigningReceipt({...full,asset:intel.target.archive},intel).deltas,intel.deltas)
})
test('optional patch failures discard partial output but inconsistent descriptors fail closed',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ecnu-patch-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const selected=plan([release(from),release(version)])
 for(const [message,reason] of [['BinaryDelta timed out','patch-timeout'],['tree mismatch','patch-failed'],['','delta-larger-than-half-full-archive']]){
  const result=await generatePatch(selected,root,async scratch=>{
   await writeFile(join(scratch,'partial.zip'),'partial')
   if(message)throw new Error(message)
   return []
  })
  assert.deepEqual(result,{deltas:[],skippedBases:[{version:from,reason}]})
  assert.deepEqual(await readdir(root),[])
 }
 await assert.rejects(generatePatch(selected,root,async()=>[{from,name:'other.zip'}]))
})
