import assert from 'node:assert/strict'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, lstat } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { unpackArtifact } from './artifact-zip.mjs'
import { sha256File } from './util.mjs'
import { safePath, validatePolicy, validateSigningRun } from './protocol.mjs'

export const policyPath = 'edition/windows-signing.json'
export const usesSchoolSigning = repository => repository?.toLowerCase() === 'ecnu/eduwork-ecnu'
export function candidateWorkflow(repository) {
  assert(usesSchoolSigning(repository),'Windows signing is only enabled for EduWork-ECNU')
  return '.github/workflows/development-windows.yml'
}

// Only signing may start before the Mac matrix completes. Publication still
// validates the complete workflow and the original Windows artifact identity.
export async function windowsSigningSource(github, { repository, runId, commit }) {
  const workflow = candidateWorkflow(repository)
  assert.match(runId, /^[1-9][0-9]*$/)
  const path = `/actions/runs/${runId}`
  const source = await github.request(path)
  assert.equal(String(source.id), runId)
  assert.equal(source.repository.full_name.toLowerCase(), repository.toLowerCase())
  assert.equal(source.path, workflow)
  assert.equal(source.event, 'workflow_dispatch')
  assert.equal(source.head_sha, commit)
  if (source.status === 'completed') {
    assert.equal(source.conclusion, 'success')
    return github.artifact(runId, 'windows-unsigned')
  }
  assert.equal(source.head_branch, 'main')
  assert(['in_progress', 'queued'].includes(source.status) && source.conclusion === null)
  assert(Number.isSafeInteger(source.run_attempt) && source.run_attempt > 0)
  const { jobs, total_count } = await github.request(`${path}/attempts/${source.run_attempt}/jobs?per_page=100`)
  assert.equal(jobs.length, total_count, 'Incomplete candidate job list')
  for (const name of ['policy', 'Build (windows)']) {
    const matches = jobs.filter(job => job.name === name)
    assert.equal(matches.length, 1, `Expected exactly one ${name} job`)
    const [job] = matches
    assert.equal(job.run_id, source.id)
    assert.equal(job.run_attempt, source.run_attempt)
    assert.equal(job.head_sha, commit)
    assert.equal(job.status, 'completed', name)
    assert.equal(job.conclusion, 'success', name)
    if (name === 'Build (windows)') {
      for (const step of ['Build and validate the exact desktop archive',
        'Qualify the per-user Windows installer before requesting signatures',
        'Verify the assembled school calendar',
        'Check independent school configuration and Skills feeds',
        'Accept school browser settings and page state in the packaged desktop',
        'Validate institution plugins with the assembled Runtime',
        'Retain validation reports', 'Retain candidate files for acceptance before publication']) {
        assert.deepEqual(job.steps.filter(s => s.name === step).map(s => s.conclusion), ['success'], step)
      }
    }
  }
  await github.artifact(runId, 'windows-validation')
  await github.artifact(runId, 'windows-nsis-input')
  const artifact = await github.artifact(runId, 'windows-unsigned')
  const current = await github.request(path)
  assert.equal(current.id, source.id)
  assert.equal(current.head_sha, commit)
  assert.equal(current.run_attempt, source.run_attempt, 'Candidate rerun during verification')
  assert(['in_progress', 'queued'].includes(current.status) && current.conclusion === null ||
    current.status === 'completed' && current.conclusion === 'success', 'Candidate stopped')
  return artifact
}
export async function localSigningPolicy(editionRoot) {
  const bytes = await readFile(join(editionRoot, policyPath)).catch(error => { if(error.code !== 'ENOENT') throw error; return null })
  if (!bytes) return null
  const policy = JSON.parse(bytes); validatePolicy(policy); return policy
}
export const unpackSafe = unpackArtifact
export function signingGitHub(repository, token) {
  candidateWorkflow(repository)
  assert(token, 'GitHub read token required for provenance')
  const api = `https://api.github.com/repos/${repository}`
  const headers = {Authorization:`Bearer ${token}`, Accept:'application/vnd.github+json', 'User-Agent':'EduWork-Windows-Signing', 'X-GitHub-Api-Version':'2022-11-28'}
  async function request(path, optional = false) {
    const response = await fetch(api + path, {headers})
    if (optional && response.status === 404) return null
    assert(response.ok, `GitHub HTTP ${response.status}: ${path}`)
    return response.json()
  }
  async function sourceBytes(path, commit, optional = false) {
    assert.match(commit, /^[a-f0-9]{40}$/); safePath(path)
    const entry = await request(`/contents/${path}?ref=${commit}`, optional)
    if (!entry) return null
    assert.equal(entry.type,'file'); assert.equal(entry.encoding,'base64')
    return Buffer.from(entry.content,'base64')
  }
  async function sourceJSON(path, commit, optional = false) {
    const bytes = await sourceBytes(path, commit, optional)
    return bytes === null ? null : JSON.parse(bytes.toString('utf8'))
  }
  async function artifact(runId, name) {
    assert.match(String(runId),/^[1-9][0-9]*$/)
    const result = await request(`/actions/runs/${runId}/artifacts?per_page=100`)
    assert(result.total_count <= 100, 'Ambiguous artifact pagination')
    const found = result.artifacts.filter(a=>a.name===name && !a.expired)
    assert.equal(found.length,1,`Missing/ambiguous artifact ${name}`)
    const a=found[0];assert.match(a.digest,/^sha256:[a-f0-9]{64}$/)
    assert.equal(String(a.workflow_run.id),String(runId))
    return {id:String(a.id),name:a.name,sha256:a.digest.slice(7),bytes:a.size_in_bytes}
  }
  async function download(identity, archive, directory) {
    const redirect = await fetch(`${api}/actions/artifacts/${identity.id}/zip`, {headers,redirect:'manual'})
    assert.equal(redirect.status,302)
    const location = new URL(redirect.headers.get('location')); assert.equal(location.protocol,'https:')
    const response = await fetch(location); assert(response.ok,`Artifact HTTP ${response.status}`)
    await mkdir(dirname(archive),{recursive:true})
    await pipeline(Readable.fromWeb(response.body),createWriteStream(archive,{flags:'wx'}))
    assert.equal((await lstat(archive)).size,identity.bytes)
    assert.equal(await sha256File(archive),identity.sha256,'Artifact ZIP digest mismatch')
    await unpackSafe(archive,directory)
  }
  async function signingRun(runId, editionCommit) {
    const run = await request(`/actions/runs/${runId}`)
    validateSigningRun(run,{repository,editionCommit,runId:String(runId)})
    return run
  }
  return {request,sourceBytes,sourceJSON,artifact,download,signingRun}
}
