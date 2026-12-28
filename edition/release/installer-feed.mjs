// Generate a deployment plan only. Upload and activation remain separate.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { installerPolicy, feedURL, setupFile } from './windows-signing/installed-id.mjs'
import { validateInstalledFeed } from './windows-signing/installed-validation.mjs'
import { validateSigningReceipt } from './windows-signing/receipt.mjs'
import { localSigningPolicy } from './windows-signing/io.mjs'
import { fileIdentity } from './windows-signing/operations.mjs'

// Call with the versions read back from both live feeds and the reviewed
// public target. Copy the same verified metadata bytes to the chosen keys.
export function installedPromotion(version,{stable,development},compareVersions) {
  const policy=installerPolicy(version)
  assert(policy && installerPolicy(stable)?.releaseChannel==='stable' && installerPolicy(development))
  const destinations=[]
  if(policy.releaseChannel==='stable'){
    assert(compareVersions(version,stable)>=0,'Stable downgrade')
    destinations.push('latest.yml')
  }else{
    assert(compareVersions(version,stable)>0,'Preview is behind stable')
    assert(compareVersions(version,development)>=0,'Preview downgrade')
  }
  if(compareVersions(version,development)>=0)destinations.push('dev.yml')
  return destinations
}

export function pilotPlan(manifest,version,assets,baseURL,directInstall) {
  const policy=installerPolicy(version)
  assert(policy)
  assert.equal(manifest.channel,policy.releaseChannel)
  assert.equal(manifest.distribution,'eduwork-chatecnu')
  assert.equal(manifest.version,version)
  assert.equal(manifest.target,'windows-amd64')
  assert(!('portableMigration' in manifest || 'portableMigrationSameVersion' in manifest))
  let field='portableMigrationSameVersion'
  if(directInstall!==undefined) {
    assert.equal(directInstall.version,version,'Direct install must name this exact release')
    // Older portable clients rely on the installer itself to ask before migration.
    assert.match(directInstall.installerInclude,/^!macro customInit\s+!insertmacro EduWorkConfirmPortableMigration\s*$/m,
      'The pinned Windows installer must call the portable migration confirmation')
    field='portableMigration'
  }
  const origin=new URL(feedURL).origin
  const bridge=origin+'/chatecnu-work/releases-bridge/'+policy.releaseChannel+'/'
  assert.equal(baseURL,bridge+version+'/')
  const [exe,map,channel]=assets
  assert.deepEqual(assets.map(f=>f.name),[setupFile(version),setupFile(version)+'.blockmap',policy.metadata])
  for(const f of assets) {
    assert(Number.isSafeInteger(f.bytes)&&f.bytes>0&&f.bytes<2**31)
    assert.match(f.sha256,/^[0-9a-f]{64}$/)
  }
  const target={fileName:exe.name,bytes:exe.bytes,sha256:exe.sha256}
  return {
    manifest:{...manifest,[field]:target},
    plan:{version,channel:policy.releaseChannel,
      immutable:[{...exe,url:bridge+exe.name},...[exe,map].map(f=>({...f,url:feedURL+'/'+f.name}))],
      installedPointer:{...channel,url:feedURL+'/'+policy.metadata}}
  }
}

export async function preparePilot(manifest,receipt,archiveDirectory,baseURL,directInstall) {
  const policy=await localSigningPolicy(fileURLToPath(new URL('../../',import.meta.url)))
  validateSigningReceipt(receipt,policy)
  const assets=await validateInstalledFeed(archiveDirectory,receipt)
  for(const {name,bytes,sha256} of assets) {
    assert.deepEqual(await fileIdentity(join(archiveDirectory,name)),{bytes,sha256})
    assert.equal((await readFile(join(archiveDirectory,name+'.sha256'),'utf8')).trim(),sha256+'  '+name)
  }
  return pilotPlan(manifest,receipt.version,assets,baseURL,directInstall)
}
