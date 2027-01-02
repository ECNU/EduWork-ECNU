import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// Compiled by the pinned shell. These bytes vary by build, unlike the
// third-party PE lock. Bind each input to its own unsigned shell receipt.
const modules = ['shared-texture-hop', 'shared-texture-ingress', 'frame-forwarding']
const helper = 'dsh-app-cast-helper'
const names = new Map(modules.map(name => ['resources/app/lib/native/win32-x64/' + name + '.node', name]))
names.set('resources/product/d/node_modules/@deepseek-ai/dsh-app-cast/native/bin/win32-x64/' + helper + '.exe', helper)
const hashes = [...names.values(), 'frame-forwarding.LICENSE', 'node-api-headers.LICENSE', 'win-delay-load.LICENSE'].sort()

export function frameTargets(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-|$)/.exec(version)
  if (!match) return []
  const [, major, minor, patch] = match.map(Number)
  return major > 0 || minor > 5 || (minor === 5 && patch >= 2) ? [...names.keys()] : []
}

export function frameHash(frame, path) {
  return names.has(path) ? frame?.hashes[names.get(path)] : undefined
}

export function validateFrameInputs(frame) {
  assert.deepEqual(Object.keys(frame).sort(), ['commit', 'hashes', 'inputsSHA256', 'platform', 'sdk'])
  assert.equal(frame.platform, 'win32-x64')
  assert.equal(frame.commit, '42235f1263a2e7bd2e07617d27f498dcbb77a261')
  assert.equal(frame.sdk, '0.2.5')
  assert.equal(frame.inputsSHA256, 'f25605af027580a37ac341101457f3730e8e8464ac2218d1c1cda68a80f83321')
  assert.deepEqual(Object.keys(frame.hashes).sort(), hashes)
  for (const key of hashes) assert.match(frame.hashes[key], /^[0-9a-f]{64}$/)
}

export async function frameInputs(root, version) {
  if (!frameTargets(version).length) return undefined
  const receipt = JSON.parse(await readFile(join(root, 'resources/app/source-receipt.json'), 'utf8'))
  assert.equal(receipt.dshVersion, '0.3.0-rc.5')
  validateFrameInputs(receipt.frameNatives)
  assert.equal(receipt.dshCommit, receipt.frameNatives.commit)
  return receipt.frameNatives
}

// Check all four paths before passing the remaining rows to the static PE lock.
// Installed paths have already been mapped back to portable names.
export function checkFrameInventory(rows, frame, phase, policy, signed) {
  if (frame === undefined) return rows
  validateFrameInputs(frame)
  const pending = new Set(names.keys())
  const others = []
  for (const row of rows) {
    if (!names.has(row.path)) {
      others.push(row)
      continue
    }
    assert(pending.delete(row.path), 'Duplicate frame binary: ' + row.path)
    const original = frameHash(frame, row.path)
    if (phase === 'source') {
      assert.equal(row.status, 'NotSigned')
      assert.equal(row.sha256, original, row.path)
    } else {
      const matches = signed.filter(file => file.path === row.path)
      assert.equal(matches.length, 1, row.path)
      const [file] = matches
      assert.equal(file.originalSHA256, original, row.path)
      assert.equal(row.status, 'Valid')
      assert.equal(row.thumbprint, policy.thumbprint)
      assert.match(file.sha256, /^[a-f0-9]{64}$/)
      assert.equal(row.sha256, file.sha256, row.path)
    }
  }
  assert.equal(pending.size, 0, 'Missing native frame binary')
  return others
}
