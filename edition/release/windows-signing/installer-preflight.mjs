import { uninstaller } from './installed-id.mjs'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { readFile, cp } from 'node:fs/promises'
import { buildInstalled, exerciseInstaller } from './installed-candidate.mjs'
import { coreModule, coreRoot } from './core.mjs'
import { writeJSON } from './util.mjs'

assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted')
const workspace = resolve(process.argv[2])
const receipt = JSON.parse(await readFile(join(workspace,'publish/release-receipt.json'),'utf8'))
assert.equal(receipt.passed,true)
assert.equal(receipt.checks.desktopLaunch,'passed')
assert.equal(receipt.editionCommit,process.env.GITHUB_SHA)
const {verifyElectronBuilderLock}=await coreModule('scripts/pack-windows-installer.mjs')
await verifyElectronBuilderLock(join(workspace,'upstream'),join(coreRoot(),'scripts/electron-builder/node_modules/electron-builder/cli.js'))
const uninstallerFile=join(workspace,uninstaller)
const {path,candidate}=await buildInstalled({uninstallerFile,portable:join(workspace,'desktop/electron-candidate'),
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
