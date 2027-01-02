// The lock is reviewed before requesting signatures, never derived from the
// unsigned candidate by the signer. Changes to a dependency require review.
import { checkFrameInventory } from './frame-inputs.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const files = JSON.parse(readFileSync(new URL('./native-inputs.json', import.meta.url), 'utf8'))
export const nativeInputs = new Map(files.map(file => [file.path, Object.freeze(file)]))
assert.equal(nativeInputs.size, files.length)
assert.equal(new Set(files.map(file => file.path.toLowerCase())).size, files.length)
for (const file of files) {
  assert(['Valid', 'NotSigned'].includes(file.status))
  assert.match(file.sha256, /^[0-9a-f]{64}$/)
  assert(file.source.length > 0)
}
export const supplement = Object.freeze(files.filter(file => file.status === 'NotSigned').map(file => file.path))
export function requiresCoverage(version) {
  const [,major,minor,patch] = /^(\d+)\.(\d+)\.(\d+)(?:-|$)/.exec(version)
  return +major > 0 || +minor > 4 || (+minor === 4 && +patch >= 16)
}

// Only the DSH tree moves. Refuse a loose duplicate even if its bytes match.
export function checkInstalledInventory(rows, policy, signed, frame) {
  const unpacked='resources/product/app.asar.unpacked/dsh/'
  const mapped=rows.map(row=>{
    assert(!row.path.startsWith('resources/product/d/'), 'Unexpected loose runtime')
    return row.path.startsWith(unpacked)
      ? {...row,path:'resources/product/d/'+row.path.slice(unpacked.length)} : row
  })
  checkInventory(mapped,'delivered',policy,signed,frame)
}

export function checkInventory(rows, phase, policy, signed = [], frame) {
  assert(['source','delivered'].includes(phase))
  rows = checkFrameInventory(rows, frame, phase, policy, signed)
  assert.equal(rows.length, files.length, 'Native input count changed')
  assert.equal(new Set(rows.map(file => file.path)).size, files.length, 'Duplicate native file')
  const signedFiles = new Map(signed.map(file => [file.path, file]))
  for (const row of rows) {
    const original = nativeInputs.get(row.path)
    assert(original, 'Unreviewed native path: ' + row.path)
    if (phase === 'delivered' && original.status === 'NotSigned') {
      assert.equal(row.status,'Valid', row.path)
      assert.equal(row.thumbprint, policy.thumbprint, row.path)
      assert.equal(row.sha256, signedFiles.get(row.path)?.sha256, row.path)
    } else {
      assert.equal(row.status, original.status, row.path)
      assert.equal(row.sha256, original.sha256, row.path)
    }
  }
}
