import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import Platform from '../lib/index.js'
import { descriptors } from '../lib/typert-schemas.js'

test('mounted service registers owner UI methods; non-owner callers cannot reach the controller', async t => {
  const ctx = new Context()
  ctx.provide('oidcAccounts', { accountAuthorization: async () => null })
  const fiber = await ctx.plugin(Platform, {})
  t.after(() => fiber.dispose())
  assert.equal((await ctx.ecnuPlatform.platformState()).state, 'disabled')
  assert.equal(descriptors.find(row => row.method === 'platformState').result.schema.safeParse(await ctx.ecnuPlatform.platformState()).success, true)
  const called = [], controller = new Proxy({}, { get: (_target, method) => () => { called.push(method); return { state: 'unexpected' } } })
  for (const kind of ['agent', 'remote-user']) for (const descriptor of descriptors) {
    const receiver = { ctx: { invocation: { peer: { principal: { kind, id: 'synthetic' } } } }, controller, allowed: Platform.prototype.allowed }
    assert.deepEqual(await Platform.prototype[descriptor.method].call(receiver, {}), { state: 'permission_denied' })
  }
  assert.deepEqual(called, [])
  for (const descriptor of descriptors) assert.equal(descriptor.result.schema.safeParse({ state: 'available', ticket: 'secret' }).success, false)
})
