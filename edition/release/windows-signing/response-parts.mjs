import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { requestHash, validateResponse } from './protocol.mjs'

// Dispatch inputs and the Windows environment are bounded. Transport only
// detached, public signatures. Never accept a URL or a caller-supplied path.
export function responseParts(response, request) {
  validateResponse(response, request)
  const { entries, ...binding } = response
  const parts = []
  for (let start = 0; start < entries.length; start += 32) {
    const part = { ...binding, start, entries: entries.slice(start, start + 32) }
    assert(Buffer.byteLength(JSON.stringify(part)) < 28000)
    parts.push(part)
  }
  return parts
}
export function combineParts(parts, request) {
  const response = { schemaVersion: 1, kind: 'eduwork-windows-signing-response',
    requestSHA256: requestHash(request), stage: request.stage, sourceRun: request.context.sourceRun,
    requestRun: request.context.requestRun, entries: [] }
  const { entries, ...binding } = response
  for (const part of parts) {
    const { entries: slice, start, ...rest } = part
    assert.deepEqual(rest, binding)
    assert.equal(start, entries.length)
    assert(Array.isArray(slice) && slice.length > 0 && slice.length <= 32)
    entries.push(...slice)
  }
  return validateResponse(response, request)
}
export async function loadResponse({ input, request, github, output }) {
  if (input.kind !== 'eduwork-windows-signature-parts') return validateResponse(input, request)
  assert.equal(request.stage,'inner')
  assert.deepEqual(Object.keys(input).sort(), ['kind','runs'])
  assert(Array.isArray(input.runs) && input.runs.length === Math.ceil(request.entries.length / 32))
  assert.equal(new Set(input.runs).size, input.runs.length)
  const parts = []
  for (const run of input.runs) {
    assert.equal(typeof run, 'string')
    assert.match(run, /^[1-9][0-9]*$/)
    await github.signingRun(run, request.context.editionCommit)
    const artifact = await github.artifact(run,'windows-signature-part')
    assert(artifact.bytes > 0 && artifact.bytes < 40000)
    const dir = join(output, 'part-' + run)
    await github.download(artifact,dir + '.zip',dir)
    const bytes = await readFile(join(dir,'part.json'))
    assert(bytes.length < 28000)
    parts.push(JSON.parse(bytes))
  }
  return combineParts(parts, request)
}
