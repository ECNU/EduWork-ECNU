// Local only. Keep short relative digest names so a single SDK invocation can
// carry a full request even if the output directory is deeply nested.
import assert from 'node:assert/strict'
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { requestHash, validateRequest, validateResponse, validateEntrySignature } from './protocol.mjs'
import { signingTool } from './operations.mjs'

async function readRegular(file, max, optional = false) {
  const info = await lstat(file).catch(error => {
    if (optional && error.code === 'ENOENT') return null
    throw error
  })
  if (!info) return null
  assert(info.isFile() && !info.isSymbolicLink() && info.size <= max, 'Invalid local signing record')
  return (await readFile(file, 'utf8')).trim()
}

// Called only after the hosted request, original files and regenerated PE
// digests have passed the ordinary sign-request checks. No input lists from CLI.
export async function signBatch(request, output, previousOutput, invoke = signingTool) {
  validateRequest(request)
  const hash = requestHash(request)
  const directory = join(output, 'batch')
  const previous = previousOutput && join(previousOutput, 'batch')
  if (previous) assert.equal(await readRegular(join(previous, 'request.sha256'), 80), hash,
    'Previous signatures belong to another request')
  await mkdir(directory)
  await writeFile(join(directory, 'request.sha256'), hash, { flag: 'wx' })
  const pending = []
  for (const entry of request.entries) {
    const source = join(output, 'regenerated', entry.id, basename(entry.path) + '.dig')
    const digest = await readRegular(source, 128)
    assert.equal(digest, entry.digest, 'Regenerated digest changed')
    const name = entry.id + '.dig'
    await writeFile(join(directory, name), digest, { flag: 'wx' })
    const prior = previous && await readRegular(join(previous, name + '.signed'), 4096, true)
    if (prior == null) {
      pending.push(entry.id)
    } else {
      validateEntrySignature(entry, prior, request.policy)
      await writeFile(join(directory, name + '.signed'), prior, { flag: 'wx' })
    }
  }
  if (pending.length) {
    console.log(`Signing ${pending.length} of ${request.entries.length} approved files in one batch`)
    await invoke('sign', { directory, ids: pending, policy: request.policy }, directory)
  }
  const entries = []
  for (const { id } of request.entries) {
    entries.push({ id, signature: await readRegular(join(directory, id + '.dig.signed'), 4096) })
  }
  return validateResponse({ schemaVersion: 1, kind: 'eduwork-windows-signing-response',
    requestSHA256: hash, stage: request.stage, sourceRun: request.context.sourceRun,
    requestRun: request.context.requestRun, entries }, request)
}
