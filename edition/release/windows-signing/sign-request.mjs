import { hasWindowsInstaller } from './installed-id.mjs'
import { verifyUninstallerSource } from './nsis-input.mjs'
// Local hardware-key operation. All approval fields are mandatory; this script
// never accepts a digest in isolation or reads a PIN from an input/environment.
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { validateRequest, requestHash } from './protocol.mjs'
import { responseParts } from './response-parts.mjs'
import { signBatch } from './local-batch.mjs'
import { checkSigningPayload } from './operations.mjs'
import { signingGitHub, candidateWorkflow, windowsSigningSource } from './io.mjs'

const {values:v}=parseArgs({options:Object.fromEntries(['request','resume-from','payload-root','output','repository','edition-commit','core-commit','source-run','request-run','request-sha256','policy-sha256','version'].map(name=>[name,{type:'string'}]))})
for(const name of ['request','output','repository','edition-commit','core-commit','source-run','request-run','request-sha256','policy-sha256','version']) assert(v[name],`Missing --${name}`)
candidateWorkflow(v.repository)
assert.equal(process.platform,'win32','Local signing requires Windows')
assert.notEqual(process.env.GITHUB_ACTIONS,'true','Use the local hardware provider')
const request=JSON.parse(await readFile(resolve(v.request),'utf8'))
validateRequest(request,{repository:v.repository,editionCommit:v['edition-commit'],coreCommit:v['core-commit'],sourceRun:v['source-run'],requestRun:v['request-run'],requestSHA256:v['request-sha256'],policySHA256:v['policy-sha256'],version:v.version})
const github=signingGitHub(v.repository,process.env.GITHUB_TOKEN)
await github.signingRun(v['request-run'],v['edition-commit'])
const sourceArtifact=await windowsSigningSource(github,{repository:v.repository,runId:v['source-run'],commit:v['edition-commit']})
assert.deepEqual(sourceArtifact,request.context.sourceArtifact)
assert.deepEqual(await github.sourceJSON('edition/windows-signing.json',v['edition-commit']),request.policy)
assert.equal((await github.sourceJSON('core.lock.json',v['edition-commit'])).commit,request.context.coreCommit)
assert.equal((await github.sourceJSON('edition/release/windows-signing/tools.lock.json',v['edition-commit'])).commit,request.context.toolsCommit)
const output=resolve(v.output);await mkdir(output,{recursive:false})
const requestArtifact=await github.artifact(v['request-run'],'windows-signing-request')
await github.download(requestArtifact,join(output,'hosted-request.zip'),join(output,'hosted-request'))
assert.equal(requestHash(JSON.parse(await readFile(join(output,'hosted-request/request.json'),'utf8'))),requestHash(request),'Request does not belong to the approved run')
let payloadRoot
if(v['payload-root']) payloadRoot=resolve(v['payload-root'])
else {
  const filesArtifact=await github.artifact(v['request-run'],'windows-signing-files')
  payloadRoot=join(output,'hosted-files')
  await github.download(filesArtifact,join(output,'hosted-files.zip'),payloadRoot)
}
if(request.stage==='inner' && hasWindowsInstaller(request.context.version)) await verifyUninstallerSource(github,request,output)
await checkSigningPayload(request,payloadRoot,join(output,'regenerated'))
const response=await signBatch(request,output,v['resume-from'] && resolve(v['resume-from']))
await writeFile(join(output,'response.json'),JSON.stringify(response),{flag:'wx'})
if (response.entries.length > 32) {
  for (const [index,part] of responseParts(response,request).entries()) {
    await writeFile(join(output,'response-part-' + index + '.json'),JSON.stringify(part),{flag:'wx'})
  }
}
console.log(`Signed ${response.entries.length} approved ${response.stage} files. Response: ${join(output,'response.json')}`)
