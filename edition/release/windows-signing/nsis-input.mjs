import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fileIdentity } from './operations.mjs'
import { uninstaller } from './installed-id.mjs'

// Always use the proof input of the same native candidate, never a locally
// supplied uninstaller or an artifact attached to the signing job.
export async function fetchUninstaller(github,sourceRun,work) {
  const artifact=await github.artifact(sourceRun,'windows-nsis-input')
  const root=join(work,'nsis-source')
  await github.download(artifact,root+'.zip',root)
  return join(root,uninstaller)
}
export async function verifyUninstallerSource(github,request,work) {
  const file=await fetchUninstaller(github,request.context.sourceRun,work)
  const entry=request.entries.find(e=>e.path===uninstaller)
  assert.deepEqual(await fileIdentity(file),{bytes:entry.inputBytes,sha256:entry.inputSHA256})
}
