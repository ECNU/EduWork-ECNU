import assert from 'node:assert/strict'
import { join, posix } from 'node:path'
import { pathToFileURL } from 'node:url'

const runtime = 'Contents/Resources/product/d'
const platforms = ['darwin-arm64', 'darwin-x64']

// Only the signed, notarized provider applications verified by the pinned
// public core own the user's Screen Recording identity. Never match by name.
export function captureRoots(rows) {
  assert.deepEqual(rows.map(row => row.platform).sort(), platforms)
  return rows.map(({ path, platform, bundle, owner, helper, teamId }) => {
    for (const digest of [bundle, owner, helper]) assert.match(digest, /^[a-f0-9]{64}$/)
    assert.match(teamId, /^[A-Z0-9]{10}$/)
    assert.equal(path, 'node_modules/@deepseek-ai/dsh-cua-macos/native/bin/' +
      platform + '/' + bundle + '/DSH Computer Use.app')
    return posix.join(runtime, path)
  })
}

export async function verifyCaptureApps(core, app, version, exec) {
  // Only the historic release plans predate the native capture channel.
  if (/^0\.(?:4\.\d+|5\.[01])(?:-|$)/.test(version)) return []
  const { verifyMacCapture } = await import(pathToFileURL(join(core, 'dsh-electron/scripts/frame-natives.mjs')))
  const rows = await verifyMacCapture(join(app, runtime))
  for (const root of captureRoots(rows)) {
    const path = join(app, root)
    await exec('/usr/bin/xcrun', ['stapler', 'validate', path])
    await exec('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=4', path])
  }
  return rows
}

export function schoolSigningInputs({ binaries, bundles }, verified) {
  const roots = verified.length ? captureRoots(verified) : []
  for (const root of roots) {
    assert(bundles.includes(root), 'Missing capture bundle')
    for (const file of ['Contents/MacOS/dsh-cua-native', 'Contents/Helpers/dsh-app-cast-helper'])
      assert(binaries.includes(root + '/' + file), 'Missing capture binary')
  }
  const owned = path => !roots.some(root => path === root || path.startsWith(root + '/'))
  const signable = binaries.filter(owned)
  return { binaries: signable,
    bundles: bundles.filter(bundle => owned(bundle) && signable.some(file => file.startsWith(bundle + '/'))) }
}
