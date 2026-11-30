import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import Feedback from '../lib/index.js'

test('non-owner feedback RPCs cannot read local transcripts or submit account writes', async t => {
  const ctx = new Context(); let reads = 0, requests = 0
  ctx.provide('oidcAccounts', { authorizedFetch: async () => { requests++; throw Error('Unexpected request') } })
  ctx.provide('sessions', { get: () => { reads++; return null } })
  ctx.provide('sessionPersistence', { stat: async () => null })
  const fiber = await ctx.plugin(Feedback, { profileID: 'school', providerID: 'school-models', modelBaseURL: 'https://example.test/v1', workerBaseURL: 'https://example.test/api/worker/v1' })
  t.after(() => fiber.dispose())
  for (const kind of ['agent', 'remote-user']) {
    const guest = ctx.extend({ invocation: { peer: { principal: { kind, id: 'guest' } } } })
    for (const method of ['preview', 'read', 'submit']) assert.deepEqual(await guest.ecnuFeedback[method]('session-one', 'message-one', {}), { state: 'permission_denied' })
  }
  assert.equal(reads, 0); assert.equal(requests, 0)
  assert.deepEqual(await ctx.ecnuFeedback.preview('session-one', 'message-one'), { state: 'ineligible' })
  const owner = ctx.extend({ invocation: { peer: { principal: { kind: 'owner' } } } })
  assert.deepEqual(await owner.ecnuFeedback.preview('session-one', 'message-one'), { state: 'ineligible' })
  assert.equal(reads, 2)
})
