import { uninstaller } from './installed-id.mjs'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { readFile, cp } from 'node:fs/promises'
import { buildInstalled, exerciseInstaller } from './installed-candidate.mjs'
import { signingTool } from './operations.mjs'
import { ownedWindowsFiles } from './protocol.mjs'
import { checkInventory, requiresCoverage } from './native-inputs.mjs'
import { writeJSON } from './util.mjs'

assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
const workspace = resolve(process.argv[2])
const receipt = JSON.parse(await readFile(join(workspace,'publish/release-receipt.json'),'utf8'))
assert.equal(receipt.passed,true)
assert.equal(receipt.checks.desktopLaunch,'passed')
assert.equal(receipt.editionCommit,process.env.GITHUB_SHA)
// Fail early on dependency drift. The signing workflow independently
// inventories the delivered archive and enforces this same lock.
const portable=join(workspace,'desktop/electron-candidate')
const inventory=join(workspace,'native-inventory.json')
await signingTool('inventory',{root:portable,exclude:ownedWindowsFiles(receipt.version),output:inventory},join(workspace,'inventory'))
const rows=JSON.parse(await readFile(inventory,'utf8'))
await writeJSON(join(workspace,'evidence-public/native-inventory.json'),{
  version:receipt.version,coreCommit:receipt.coreCommit,editionCommit:receipt.editionCommit,
  files:rows.map(({path,sha256,status})=>({path,sha256,status})),
})
if (requiresCoverage(receipt.version)) checkInventory(rows,'source')
const uninstallerFile=join(workspace,uninstaller)
const {path,candidate}=await buildInstalled({uninstallerFile,portable,upstream:join(workspace,'upstream'),
  receipt,work:join(workspace,'nsis-preview')})
const work=join(workspace,'nsis-acceptance')
const accepted=await exerciseInstaller({uninstallerFile,executable:path,candidate,work}).catch(async error=>{
  // Only the fixed, redacted diagnostics from accept-browser-desktop.
  await cp(join(work,'evidence-public/browser-desktop'),join(workspace,'evidence-public/installed-browser'),
    {recursive:true,errorOnExist:true,force:false}).catch(()=>console.warn('No installed browser diagnostics available'))
  throw error
})
await writeJSON(join(workspace,'evidence-public/nsis-preview.json'),{
  version:receipt.version,coreCommit:receipt.coreCommit,editionCommit:receipt.editionCommit,
  signed:false,installation:accepted,
})
