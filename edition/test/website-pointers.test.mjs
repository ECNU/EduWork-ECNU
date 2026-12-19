import assert from 'node:assert/strict'
import test from 'node:test'
import {websiteManifest,verifyWebsiteRelease,websitePlatforms} from '../release/website-pointers.mjs'

function fixture(version='0.4.6'){
 const root='https://github.com/ECNU/EduWork-ECNU/releases'
 const assets=Object.values(websitePlatforms).map(spec=>{
  const name=`EduWork-ECNU-${version}-${spec.suffix}`
  return {name,size:123,digest:'sha256:'+'a'.repeat(64),browser_download_url:`${root}/download/v${version}/${name}`}
 })
 return {tag_name:'v'+version,html_url:`${root}/tag/v${version}`,draft:false,prerelease:version.includes('-'),published_at:'2026-10-18T14:13:22Z',assets}
}
function server(release,mutate=()=>{},channel='stable'){
 const replies=new Map()
 for(const [platform,spec] of Object.entries(websitePlatforms)){
  const manifest=websiteManifest(release,platform,undefined,channel),asset=manifest.artifacts[0]
  replies.set('https://ecnunic-data-cdn.oss-cn-shanghai.aliyuncs.com/chatecnu-work/releases-bridge/'+channel+'/website/'+spec.pointer,{body:manifest,headers:{'Cache-Control':'no-cache','Access-Control-Allow-Origin':'*'}})
  for(const item of [asset,manifest.installedArtifact].filter(Boolean)){
   replies.set(item.url,{body:null,headers:{'Content-Length':String(item.bytes)}})
   replies.set(item.sha256Url,{body:item.sha256+'  '+item.fileName+'\n'})
  }
 }
 mutate(replies)
 return async url=>{const reply=replies.get(url);if(!reply)return new Response(null,{status:404});return new Response(typeof reply.body==='object'&&reply.body!==null?JSON.stringify(reply.body):reply.body,{status:reply.status??200,headers:reply.headers})}
}

test('stable website chooses Windows setup and Mac DMG from exact release assets',()=>{
 const release=fixture(),before=structuredClone(release)
 assert.equal(websiteManifest(release,'windows').artifacts[0].format,'setup-zip')
 assert.equal(websiteManifest(release,'macos').artifacts[0].format,'dmg')
 assert.equal(websiteManifest(release,'macos-x64').target,'darwin-amd64')
 const exe=websiteManifest(release,'windows-exe')
 assert.equal(exe.artifacts[0].format,'setup-exe')
 assert.deepEqual(exe.fallbackArtifact,websiteManifest(release,'windows').artifacts[0])
 assert.notEqual(websitePlatforms.windows.pointer,websitePlatforms['windows-exe'].pointer)
 assert.deepEqual(release,before)
})
for(const [name,mutate] of [
 ['prerelease',r=>{r.prerelease=true}],['dev tag',r=>{r.tag_name='v0.4.6-dev.1'}],['draft',r=>{r.draft=true}],
 ['missing installer',r=>{r.assets=[]}],['ambiguous installer',r=>{r.assets.push(r.assets[0])}],
 ['missing digest',r=>{delete r.assets[0].digest}],['different repository',r=>{r.html_url=r.html_url.replace('-ECNU','')}],
])test(`website rejects ${name}`,()=>{const release=fixture();mutate(release);assert.throws(()=>websiteManifest(release,'windows'))})

test('delivery verification accepts both current installer pointers',async()=>{
 const release=fixture(),result=await verifyWebsiteRelease(release,{fetcher:server(release)})
 assert.equal(result.websiteVerified,true);assert.equal(result.platforms.length,4)
})

test('preview pointers require a published dated school dev release and use a separate OSS path',async()=>{
 const version='0.4.14-dev.20261115.1',release=fixture(version)
 assert.throws(()=>websiteManifest(release,'windows-exe'))
 for(const invalid of [fixture(),fixture('0.4.14-beta.1'),{...release,draft:true},{...release,prerelease:false}]){
  assert.throws(()=>websiteManifest(invalid,'windows-exe',undefined,'development'))
 }
 const exe=websiteManifest(release,'windows-exe',undefined,'development')
 assert.equal(exe.channel,'development')
 assert.equal(exe.release.schoolReleaseUrl,release.html_url)
 assert.equal(exe.release.publicReleaseUrl,undefined)
 for(const item of [exe.artifacts[0],exe.fallbackArtifact])assert.ok(item.url.includes('/development/'+version+'/'))
 const result=await verifyWebsiteRelease(release,{channel:'development',fetcher:server(release,()=>{},'development')})
 assert.equal(result.platforms.length,4)
 assert.ok(result.platforms.every(p=>p.pointerURL.includes('/development/website/')))
})

for(const [version,channel] of [['0.4.16','stable'],['0.4.16-dev.20261217.1','development']])
test(channel+' Windows prefers the verified installer and keeps both portable routes',async()=>{
 const release=fixture(version)
 const name=`EduWork@ECNU-Setup-${version}-x64.exe`
 const setup={name,state:'uploaded',size:456,digest:'sha256:'+'f'.repeat(64),
  browser_download_url:`https://github.com/ECNU/EduWork-ECNU/releases/download/v${version}/${encodeURIComponent(name)}`}
 const manifest=()=>websiteManifest(release,'windows-exe',undefined,channel)
 for(const assets of [[],[setup,setup],[{...setup,state:'starter'}],[{...setup,digest:null}],
  [{...setup,digest:release.assets[0].digest}],[{...setup,browser_download_url:release.assets[0].browser_download_url}]]){
  release.assets.splice(4,2,...assets)
  assert.throws(manifest)
 }
 release.assets.splice(4,2,setup)
 const {installedArtifact,artifacts,fallbackArtifact}=manifest()
 assert.equal(installedArtifact.format,'installed-exe')
 assert.ok(installedArtifact.url.endsWith('/'+channel+'/'+version+'/'+name))
 assert.equal(artifacts[0].format,'setup-exe')
 assert.equal(fallbackArtifact.format,'setup-zip')
 assert.equal(websiteManifest(release,'windows',undefined,channel).installedArtifact,undefined)
 assert.equal(websiteManifest(fixture('0.4.15'),'windows-exe').installedArtifact,undefined)
 const verify=mutate=>verifyWebsiteRelease(release,{channel,fetcher:server(release,mutate,channel)})
 assert.ok((await verify()).platforms.some(p=>p.installer===name))
 for(const asset of [installedArtifact,artifacts[0],fallbackArtifact]){
  await assert.rejects(verify(map=>map.delete(asset.sha256Url)),/checksum unavailable/)
 }
})

test('Mac verification accepts only a signed object bound to the GitHub digest',async()=>{
 const release=fixture()
 function signedMac(replies,matching){
  for(const row of [...replies.values()]){
   const asset=row.body?.artifacts?.[0]
   if(asset?.format!=='dmg')continue
   const old=asset.url
   asset.url=old.replace('/'+asset.fileName,'/signed/'+(matching?asset.sha256:'b'.repeat(64))+'/'+asset.fileName)
   asset.sha256Url=asset.url+'.sha256'
   replies.set(asset.url,replies.get(old))
   replies.set(asset.sha256Url,replies.get(old+'.sha256'))
  }
 }
 await verifyWebsiteRelease(release,{fetcher:server(release,r=>signedMac(r,true))})
 await assert.rejects(verifyWebsiteRelease(release,{fetcher:server(release,r=>signedMac(r,false))}))
})

test('EXE promotion requires both the exact EXE and the backup ZIP',()=>{
 for(const platform of ['windows','windows-exe']){
  const release=fixture()
  release.assets=release.assets.filter(a=>!a.name.endsWith(websitePlatforms[platform].suffix))
  assert.throws(()=>websiteManifest(release,'windows-exe'),/Expected one website installer/)
 }
})
for(const [name,mutate] of [
 ['old version',map=>{[...map.values()][0].body.version='0.4.3'}],
 ['one platform missing',map=>{map.delete([...map.keys()].find(k=>k.endsWith('latest-macos-arm64.json')))}],
 ['updater ZIP instead of installer',map=>{[...map.values()][0].body.artifacts[0].flavor='offline'}],
 ['installer unavailable',map=>{[...map.values()][1].status=404}],
 ['installer size mismatch',map=>{[...map.values()][1].headers['Content-Length']='124'}],
 ['checksum mismatch',map=>{[...map.values()][2].body='b'.repeat(64)}],
 ['CORS missing',map=>{delete [...map.values()][0].headers['Access-Control-Allow-Origin']}],
])test(`delivery verification fails on ${name}`,async()=>{
 const release=fixture();await assert.rejects(verifyWebsiteRelease(release,{fetcher:server(release,mutate)}))
})
