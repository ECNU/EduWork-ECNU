import test from 'node:test'
import assert from 'node:assert/strict'
import { Context, Service } from '@deepseek-ai/cordis'
import * as Registry from '@deepseek-ai/dsh-typert-registry/client'
import * as Gateway from '@deepseek-ai/dsh-api-gateway/client'
import contribution from '../lib/typert.remote-client.js'
test('official Gateway accepts import cancellation without serializing signals as business input', async t => {
  const ctx = new Context(), fibers = [], calls = []
  t.after(async () => { for (const fiber of fibers.toReversed()) await fiber.dispose() })
  fibers.push(await ctx.plugin(Registry))
  fibers.push(await ctx.plugin(class extends Service {
    constructor(ctx) {
      super(ctx, 'connection'); this.interactions = 'none'; this.isLoopback = true; this.generation = { getSnapshot: () => undefined }
      this.rpc = { open: async function* () {}, call: async (path, endpoint, payload, signal) => { calls.push({ path, endpoint, payload, signal }); return { ok: true, value: endpoint.endsWith('cloudProjects') ? { state: 'available', projects: [], incomplete: false } : endpoint.endsWith('cloudImport') ? { state: 'available', sessionID: 'session-synthetic', workspaceID: 'workspace', reused: false } : endpoint.endsWith('cloudWorkspaceBindings') ? { state: 'available', bindings: [{ projectKey: 'notebook-30', title: 'Project', workspaceID: 'workspace' }] } : { state: 'available', workspaceID: 'workspace', bindingState: 'available' } } } }
    }
  }))
  fibers.push(await ctx.plugin(Gateway))
  const unmount = await ctx.remote.$mount(contribution); t.after(unmount)
  const controller = new AbortController(), input = { lease: '11111111-1111-4111-8111-111111111111', conversationID: 'cloud-one', workspaceID: 'workspace', snapshot: 'a'.repeat(64) }
  assert.equal((await ctx.remote.ecnuCloud.cloudImport(input, controller.signal)).ok, true)
  assert.equal(calls.length, 1); assert.equal(calls[0].endpoint, 'ecnuCloud/cloudImport')
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].payload)), { args: { input } })
  controller.abort(); assert.equal(calls[0].signal.aborted, true)
  // The project workspace picker resolves a conversation before it has a projectKey.
  const destinationInput = { lease: input.lease, conversationID: input.conversationID }, destinationSignal = new AbortController()
  assert.equal((await ctx.remote.ecnuCloud.cloudDestination(destinationInput, destinationSignal.signal)).ok, true)
  assert.equal(calls.at(-1).endpoint, 'ecnuCloud/cloudDestination')
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).payload)), { args: { input: destinationInput } })
  destinationSignal.abort(); assert.equal(calls.at(-1).signal.aborted, true)
  assert.equal((await ctx.remote.ecnuCloud.cloudDestination(destinationInput)).ok, true)
  const projectSignal = new AbortController(), projectInput = { lease: input.lease, refresh: true }
  assert.equal((await ctx.remote.ecnuCloud.cloudProjects(projectInput, projectSignal.signal)).ok, true)
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).payload)), { args: { input: projectInput } })
  projectSignal.abort(); assert.equal(calls.at(-1).signal.aborted, true)
  const projects = descriptorsFor('cloudProjects'), detail = descriptorsFor('cloudProject')
  assert.deepEqual(projects.parse({ lease: input.lease, refresh: true }), { lease: input.lease, refresh: true })
  assert.throws(() => detail.parse({ lease: input.lease, projectKey: 'notebook-30', refresh: true }))
  for (const method of ['cloudWorkspaceState', 'cloudWorkspaceConnect', 'cloudWorkspaceDisconnect', 'cloudWorkspaceBindings', 'cloudRegisterProjectSession']) {
    const cancellation = new AbortController(), args = { lease: input.lease, ...(method === 'cloudWorkspaceBindings' ? {} : { projectKey: 'notebook-30', workspaceID: 'workspace' }), ...(['cloudWorkspaceState', 'cloudRegisterProjectSession'].includes(method) ? { sessionID: 'session-synthetic' } : {}) }
    assert.equal((await ctx.remote.ecnuCloud[method](args, cancellation.signal)).ok, true)
    const call = calls.at(-1); assert.equal(call.endpoint, 'ecnuCloud/' + method)
    assert.deepEqual(JSON.parse(JSON.stringify(call.payload)), { args: { input: args } })
    cancellation.abort(); assert.equal(call.signal.aborted, true)
  }
})

function descriptorsFor(method) { return contribution.descriptors.find(row => row.method === method).parameters[0].codec.schema }
