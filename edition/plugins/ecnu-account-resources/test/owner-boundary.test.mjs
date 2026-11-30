import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import Resources from '../lib/index.js'

test('points and invitation RPCs reject non-owners before account access', async t => {
  const ctx = new Context(); let accessed = 0
  ctx.provide('oidcAccounts', { accountIdentity: async () => { accessed++; return null } })
  const fiber = await ctx.plugin(Resources, { profileIDs: ['school'] })
  t.after(() => fiber.dispose())
  for (const kind of ['agent', 'remote-user']) {
    const guest = ctx.extend({ invocation: { peer: { principal: { kind, id: 'guest' } } } })
    for (const method of ['points', 'accountState', 'invitation']) assert.deepEqual(await guest.ecnuAccountResources[method]('school'), { state: 'permission_denied' })
  }
  assert.equal(accessed, 0)
  const owner = ctx.extend({ invocation: { peer: { principal: { kind: 'owner' } } } })
  assert.deepEqual(await owner.ecnuAccountResources.points('school'), { state: 'not_configured' })
})
