import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fileIdentity } from './operations.mjs'
import { nsisInputs } from './installed-id.mjs'

// Always use the proof input of the same native candidate, never a locally
// supplied uninstaller or an artifact attached to the signing job.
export async function fetchNSISInputs(github,sourceRun,work) {
  const artifact=await github.artifact(sourceRun,'windows-nsis-input')
  const root=join(work,'nsis-source')
  await github.download(artifact,root+'.zip',root)
  return root
}
export async function verifyUninstallerSource(github,request,work) {
  const root=await fetchNSISInputs(github,request.context.sourceRun,work)
  for(const name of nsisInputs(request.context.version)) {
    const entry=request.entries.find(e=>e.path===name)
    assert.deepEqual(await fileIdentity(join(root,name)),{bytes:entry.inputBytes,sha256:entry.inputSHA256})
  }
}
