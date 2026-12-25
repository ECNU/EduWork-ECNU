import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (!process.env.EDUWORK_TEST_RUNTIME) throw Error('Select the pinned Runtime with EDUWORK_TEST_RUNTIME')
const { build } = createRequire(new URL('../../../adapters/ui/package.json', import.meta.url))('esbuild')
// Execute the actual component while controlling only its React hooks and I/O.
// These tests do not launch a window or contact a school service.
const hooks = { states: [], refs: [], stateIndex: 0, refIndex: 0, first: true, effects: [] }
globalThis.__ecnuContinuationTestHooks = hooks
const react = `const h=globalThis.__ecnuContinuationTestHooks;
export function useState(value){const i=h.stateIndex++;if(!(i in h.states))h.states[i]=value;return [h.states[i],v=>h.states[i]=typeof v==='function'?v(h.states[i]):v]}
export function useRef(value){const i=h.refIndex++;return h.refs[i]??={current:value}}
export function useEffect(fn){if(h.first)h.effects.push(fn)}
export default {createElement:(type,props,...children)=>({type,props:props??{},children})};`
const bundle = await build({ entryPoints: [fileURLToPath(new URL('../src/continuation.tsx', import.meta.url))], bundle: true, write: false, platform: 'node', format: 'esm', jsx: 'transform',
  plugins: [{ name: 'controlled-hooks', setup(b) {
    b.onResolve({ filter: /^(react|@deepseek-ai\/)/ }, a => ({ path: a.path, namespace: 'mock' }))
    b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({ loader: 'js', contents: a.path === 'react' ? react
      : a.path.includes('primitives') ? `export const Button='Button',Menu='Menu',Modal='Modal',IconChevronDownOutlineRegular='Chevron',IconFolderOpenOutlineRegular='Folder',IconLinkOutlineRegular='Link';`
        : `export const workspaceDisplayTitle=(v,f)=>v==='default-workspace'?f:v;` }))
  } }],
})
const { Continuation } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'))
const settle = () => new Promise(resolve => setImmediate(resolve))
const flatten = node => !node || typeof node !== 'object' ? [] : [node, ...(node.children ?? []).flatMap(child => Array.isArray(child) ? child.flatMap(flatten) : flatten(child))]

async function fixture(unbound = false) {
  let workspaceID = 'workspace-a', failSend = true, sessionState = 'available', originFailure = false, duringCreate
  const created = [], sent = [], validation = [], methods = []
  const props = {
    drafts: new Map(),
    preview: { lease: 'synthetic', summary: { projectID: 'project' }, importable: true }, project: { projectKey: 'notebook-1', title: 'Project' },
    api: async (_method, input) => {
      methods.push(_method)
      if (_method === 'cloudRegisterProjectSession' && originFailure) return { state: 'unavailable' }
      if (unbound) return { state: 'available', bindingState: 'unbound' }
      if (input.sessionID) { validation.push(input); if (sessionState !== 'available') return { state: sessionState } }
      return { state: 'available', bindingState: 'available', workspaceID, ...(_method === 'cloudRegisterProjectSession' ? {sessionID: input.sessionID} : {}) }
    },
    createSession: async workspace => { const session = { workspace, sessionID: 'session-in-' + workspace }; created.push(session); duringCreate?.(); return session.sessionID },
    sendSession: async (sessionID, prompt, _current, _lease, project) => { if (failSend) { failSend = false; throw Error('Transient failure before submit') } sent.push({ sessionID, prompt, project }) },
    renderFactorySlot: () => null, useWorkspaces: select => select({ items: [{ workspaceId: 'workspace-a', title: 'A' }, { workspaceId: 'workspace-b', title: 'B' }] }),
  }
  let tree
  function render() { hooks.stateIndex = 0; hooks.refIndex = 0; tree = Continuation(props); hooks.first = false }
  let cleanup = []
  async function mount() {
    for (const fn of cleanup) fn?.()
    Object.assign(hooks, { states: [], refs: [], stateIndex: 0, refIndex: 0, first: true, effects: [] })
    render(); cleanup = hooks.effects.map(effect => effect()); await settle(); render()
  }
  await mount()
  flatten(tree).find(node => node.type === 'textarea').props.onChange({ target: { value: 'Continue project' } }); render()
  return { created, sent, validation, methods, mount,
    type: value => { flatten(tree).find(node => node.type === 'textarea').props.onChange({ target: { value } }); render() },
    async acceptWorkspace() {
      flatten(tree).find(node => node.props.className === 'ecnu-adopt-workspace').props.onClick()
      await settle(); render()
    },
    originFailure: value => { originFailure = value },
    rebind: value => { workspaceID = value }, moveSession: () => { sessionState = 'missing_or_moved_session' },
    rebindDuringCreate: () => { duringCreate = () => { workspaceID = 'workspace-b' } },
    async submit() { flatten(tree).find(node => node.type === 'Button' && node.props.variant === 'primary').props.onClick(); await settle(); render() },
    draft: () => flatten(tree).find(node => node.type === 'textarea').props.value,
    alerts: () => flatten(tree).filter(node => node.props.role === 'alert').flatMap(node => node.children).join(' '),
  }
}

test('new project retry never reuses a session from a replaced workspace; restoring the original grant preserves the draft and session', async () => {
  const f = await fixture(); await f.submit()
  assert.equal(f.created.length, 1); assert.equal(f.sent.length, 0)
  f.rebind('workspace-b'); await f.submit()
  assert.equal(f.created.length, 1); assert.equal(f.sent.length, 0)
  assert.equal(f.draft(), 'Continue project'); assert.match(f.alerts(), /关联已变化/)
  f.rebind('workspace-a'); await f.submit()
  assert.deepEqual(f.sent, [{ sessionID: 'session-in-workspace-a', prompt: 'Continue project', project: { projectKey: 'notebook-1', workspaceID: 'workspace-a' } }])
  assert.equal(f.draft(), ''); assert.equal(f.created.length, 1)
  assert.ok(f.validation.every(input => input.sessionID === 'session-in-workspace-a' && input.workspaceID === 'workspace-a'))
})

test('a Session moved out of the project after creation is rejected before sending and retains the draft', async () => {
  const f = await fixture(); await f.submit(); f.moveSession(); await f.submit()
  assert.equal(f.sent.length, 0); assert.equal(f.created.length, 1)
  assert.equal(f.draft(), 'Continue project'); assert.match(f.alerts(), /移出原工作区/)
})

test('a project rebound while its new Session is being created cannot send to the previous workspace', async () => {
  const f = await fixture(); f.rebindDuringCreate(); await f.submit(); await f.submit()
  assert.equal(f.sent.length, 0); assert.equal(f.created.length, 1)
  assert.equal(f.draft(), 'Continue project'); assert.match(f.alerts(), /关联已变化/)
})


test('typing or pressing Enter in an unbound project never binds, creates or imports a session', async () => {
  const f = await fixture(true); await f.submit()
  assert.deepEqual(f.created, []); assert.deepEqual(f.sent, [])
  assert.ok(!f.methods.includes('cloudWorkspaceConnect') && !f.methods.includes('cloudImport'))
  assert.equal(f.draft(), 'Continue project'); assert.match(f.alerts(), /先选择项目工作区/)
})


test('origin storage failure prevents sending and retry registers the same new session', async () => {
  const f = await fixture(); f.originFailure(true); await f.submit()
  assert.equal(f.created.length, 1); assert.equal(f.sent.length, 0); assert.equal(f.draft(), 'Continue project')
  f.originFailure(false); await f.submit(); await f.submit()
  assert.equal(f.created.length, 1); assert.equal(f.sent.length, 1)
  assert.ok(f.methods.includes('cloudRegisterProjectSession'))
})

test('a workspace changed after preview must not silently receive the first send', async () => {
  const f = await fixture()
  f.rebind('workspace-b')
  await f.submit()
  assert.equal(f.created.length, 0)
  assert.equal(f.sent.length, 0)
  assert.equal(f.draft(), 'Continue project')
  assert.match(f.alerts(), /关联已变化/)
})

test('returning after a failed send reuses the original session and clears the draft after success', async () => {
  const f = await fixture()
  await f.submit()
  await f.mount()
  assert.equal(f.draft(), 'Continue project')
  await f.submit()
  assert.equal(f.created.length, 1)
  assert.equal(f.sent.length, 1)
  await f.mount()
  assert.equal(f.draft(), '')
})

test('a restored project draft keeps its original workspace until an explicit change, even after editing', async () => {
  const f = await fixture()
  f.rebind('workspace-b'); await f.mount()
  assert.match(f.alerts(), /工作区.*变化/)
  f.type('Edited after returning'); await f.submit(); await f.mount()
  assert.equal(f.created.length, 0); assert.equal(f.sent.length, 0)
  assert.equal(f.draft(), 'Edited after returning')
  await f.acceptWorkspace()
  assert.equal(f.created.length, 0); assert.equal(f.sent.length, 0)
  await f.mount(); await f.submit(); await f.submit()
  assert.equal(f.created.length, 1)
  assert.deepEqual(f.sent, [{ sessionID: 'session-in-workspace-b', prompt: 'Edited after returning', project: { projectKey: 'notebook-1', workspaceID: 'workspace-b' } }])
})

test('reopening in the original project workspace releases the hold without moving the draft', async () => {
  const f = await fixture()
  f.rebind('workspace-b'); await f.mount(); await f.submit()
  assert.equal(f.created.length, 0)
  f.rebind('workspace-a'); await f.mount(); await f.submit(); await f.submit()
  assert.equal(f.created.length, 1); assert.equal(f.sent[0].project.workspaceID, 'workspace-a')
})

test('emptying a failed first message and retyping after leaving keeps the same local session', async () => {
  const f = await fixture()
  await f.submit(); f.type(''); await f.mount()
  assert.equal(f.draft(), '')
  f.type('Replacement'); await f.submit()
  assert.equal(f.created.length, 1); assert.equal(f.sent.length, 1)
  assert.equal(f.sent[0].prompt, 'Replacement')
  await f.mount(); f.type('Another new message'); await f.submit()
  assert.equal(f.created.length, 2)
})
