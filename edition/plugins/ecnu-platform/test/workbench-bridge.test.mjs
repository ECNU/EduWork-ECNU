import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkbenchBridge } from '../src/workbench-bridge.mjs'

test('hidden and late tabs cannot move or hide the foreground native surface', async () => {
  const calls = [], bridge = createWorkbenchBridge(async (method, input) => { calls.push({ method, input }); return { state: 'available', handle: 'native' } }, () => true)
  const a = { target: 'music' }, b = { target: 'music' }
  bridge.claim(a); await bridge.call(a, 'platformOpen', { lease: 'login', target: 'music' })
  bridge.claim(b)
  const before = calls.length
  assert.equal((await bridge.call(a, 'platformLayout', { visible: false })).state, 'stale')
  bridge.release(a)
  assert.equal(calls.length, before)
  await bridge.call(b, 'platformLayout', { visible: true })
  assert.equal(calls.at(-1).input.visible, true)
  assert(calls.at(-1).input.revision > calls[1].input.revision)
  bridge.release(b)
  assert.equal(calls.at(-1).input.visible, false)
  assert.equal(calls.filter(c => c.method === 'platformClose').length, 0)
  bridge.dispose()
})

test('switching sessions keeps the workbench; only closing its last tab releases it', async () => {
  let count = 2
  const calls = [], bridge = createWorkbenchBridge(async (method, input) => { calls.push({ method, input }); return { state: 'available', handle: 'native' } }, () => count > 0)
  await bridge.call({ target: 'music' }, 'platformOpen', { lease: 'login' })
  count = 1; bridge.reconcile(['music'])
  assert.equal(calls.filter(c => c.method === 'platformClose').length, 0)
  count = 0; bridge.reconcile(['music'])
  assert.equal(calls.filter(c => c.method === 'platformClose').length, 1)
  bridge.dispose()
})

test('closing while authentication is pending releases the late result', async () => {
  let count = 1, resolve
  const closes = [], bridge = createWorkbenchBridge((method, input) => method === 'platformOpen' ? new Promise(r => { resolve = r }) : (closes.push(input), Promise.resolve({ state: 'closed' })), () => count > 0)
  const pending = bridge.call({ target: 'music' }, 'platformOpen', { lease: 'login' })
  count = 0; bridge.reconcile(['music']); resolve({ state: 'available', handle: 'late' })
  assert.equal((await pending).state, 'closed'); assert.deepEqual(closes, [{ lease: 'login', handle: 'late' }])
  bridge.dispose()
})
