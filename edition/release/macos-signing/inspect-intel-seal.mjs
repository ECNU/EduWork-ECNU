// Read-only diagnosis. A successful probe never qualifies an artifact for publication.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { identity, inventory } from './files.mjs'
import { validateSignedDetails } from './policy.mjs'
import { findings } from './assessment.mjs'
import { isDeepStrictEqual } from 'node:util'

const exec = promisify(execFile)
assert.equal(process.platform, 'darwin')
assert.equal(process.arch, 'x64')
const version = (await exec('/usr/bin/sw_vers', ['-productVersion'])).stdout.trim()
assert.match(version, /^15\./)
const dir = process.env.RUNNER_TEMP
const src = join(dir, 'input')
const raw = await readFile(join(dir, 'evidence/signature-inventory.json'))
assert.equal(createHash('sha256').update(raw).digest('hex'), '5d7150f123035cc49d7e5ae9cd5c96f85eab0e585f06ee16318d78b939f879dd')
const { after } = JSON.parse(raw)
const policy = JSON.parse(await readFile(new URL('../../macos-signing.json', import.meta.url)))
const receipt = JSON.parse(await readFile(join(src, 'release-receipt.json')))
assert.equal(receipt.version, '0.5.1')
assert.equal(receipt.applicationName, 'EduWork-ECNU.app')
assert.equal(receipt.developerIDSigning.runId, '52789613548')
assert.equal(receipt.developerIDSigning.signerCommit, 'cff04a465e6cfd05c68dd5bb4109f23dafdd84ff')
const stem = 'EduWork-ECNU-0.5.1-macos-x64-electron'
for (const [a, ext] of [[receipt.asset, '.zip'], [receipt.installer.asset, '.dmg']]) {
  assert.equal(a.name, stem + ext)
  assert.deepEqual(await identity(join(src, a.name)), { bytes: a.bytes, sha256: a.sha256 })
}
const zip = join(src, receipt.asset.name), dmg = join(src, receipt.installer.asset.name)
console.log('Original files verified', version, receipt.asset.sha256, receipt.installer.asset.sha256)

// Only diagnostic categories and paths already known to the signed inventory may leave the runner.
let failed = false
async function probe(label, file, args, essential = true) {
  const t = Date.now()
  let status = 0, text
  try {
    const result = await exec(file, args, { maxBuffer: 16 * 1024 * 1024 })
    text = result.stdout + result.stderr
  } catch (e) {
    text = String(e.stdout) + String(e.stderr)
    status = e.code || 'unavailable'
    if (essential) failed = true
  }
  const result = { label, status, ms: Date.now() - t, ...findings(text, after.entries) }
  if (text.includes('a sealed resource is missing or invalid')) result.sealRejected = true
  if (text.includes('source=Notarized Developer ID')) result.notarized = true
  if (label.endsWith(' tickets') && text.includes('The validate action worked')) result.stapled = true
  console.log(JSON.stringify(result))
  return status
}
async function checkApp(label, app) {
  await probe(label + ' codesign', '/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=4', app])
  const detail = await exec('/usr/bin/codesign', ['--display', '--verbose=4', app])
  validateSignedDetails(detail.stdout + detail.stderr, policy)
  await probe(label + ' tickets', '/usr/bin/xcrun', ['stapler', 'validate', app])
  if (label === 'ZIP') await probe('DMG tickets', '/usr/bin/xcrun', ['stapler', 'validate', dmg])
  const status = await probe(label + ' Gatekeeper', '/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=2', app])
  if (status) {
    await probe(label + ' system findings', '/usr/bin/log', ['show', '--last', '3m', '--style', 'compact', '--info', '--predicate',
      '(process == "syspolicyd" OR process == "spctl") AND (eventMessage CONTAINS "EduWork-ECNU.app" OR eventMessage CONTAINS "Contents/")'], false)
    await probe(label + ' distribution', '/usr/bin/syspolicy_check', ['distribution', app], false)
    for (const item of after.bundles) {
      await probe(label + ' bundle ' + item, '/usr/bin/codesign', ['--verify', '--strict', '--deep', '--verbose=4', join(app, item)])
    }
  }
  const actual = await inventory(app)
  const changed = Object.keys(after.entries).filter(p => !isDeepStrictEqual(after.entries[p], actual.entries[p]))
  const added = Object.keys(actual.entries).filter(p => !Object.hasOwn(after.entries, p)).length
  console.log(JSON.stringify({ label, changed: changed.length, knownPaths: changed.slice(0, 16), added, total: Object.keys(actual.entries).length }))
  if (changed.length || added) failed = true
  if (status) await probe(label + ' post-inventory diagnostic', '/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=4', app])
}
const unpacked = join(dir, 'signed-ticket-check')
await mkdir(unpacked)
await exec('/usr/bin/ditto', ['-x', '-k', zip, unpacked])
try {
  await checkApp('ZIP', join(unpacked, receipt.applicationName))
} catch {
  failed = true
  console.log('ZIP inspection incomplete')
}
await probe('DMG signature', '/usr/bin/codesign', ['--verify', '--strict', '--verbose=4', dmg])
await probe('DMG Gatekeeper', '/usr/sbin/spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=2', dmg])
const mount = join(dir, 'read-only-volume')
await mkdir(mount)
await exec('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, dmg])
try {
  await checkApp('mounted app', join(mount, receipt.applicationName))
} finally {
  await exec('/usr/bin/hdiutil', ['detach', mount])
}
assert(!failed, 'At least one assessment or content comparison failed')
