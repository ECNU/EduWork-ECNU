import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (!process.env.EDUWORK_TEST_RUNTIME) throw Error('Select the pinned Runtime with EDUWORK_TEST_RUNTIME')
const { build } = createRequire(resolve(process.env.EDUWORK_TEST_RUNTIME, 'package.json'))('esbuild')
// Execute the actual component while controlling only its React hooks and I/O.
// These tests do not launch a window or contact a school service.
const hooks = { states: [], refs: [], stateIndex: 0, refIndex: 0, first: true, effects: [] }
globalThis.__ecnuProjectWorkspaceTestHooks = hooks
const react = `const h=globalThis.__ecnuProjectWorkspaceTestHooks;
export function useState(value){const i=h.stateIndex++;if(!(i in h.states))h.states[i]=value;return [h.states[i],v=>h.states[i]=typeof v==='function'?v(h.states[i]):v]}
export function useRef(value){const i=h.refIndex++;return h.refs[i]??={current:value}}
export function useEffect(fn){if(h.first)h.effects.push(fn)}
export default {createElement:(type,props,...children)=>({type,props:props??{},children})};`
const bundle = await build({ entryPoints: [fileURLToPath(new URL('../src/project-workspace.tsx', import.meta.url))], bundle: true, write: false, platform: 'node', format: 'esm', jsx: 'transform',
  plugins: [{ name: 'controlled-hooks', setup(b) {
    b.onResolve({ filter: /^(react|@deepseek-ai\/)/ }, a => ({ path: a.path, namespace: 'mock' }))
    b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({ loader: 'js', contents: a.path === 'react' ? react
      : a.path.includes('primitives') ? `export const Button='Button',Menu='Menu',Modal='Modal',IconLinkOutlineRegular='Link',IconChevronDownOutlineRegular='Chevron',IconFolderOpenOutlineRegular='Folder';`
        : `export const workspaceDisplayTitle=(v,f)=>v==='default-workspace'?f:v;` }))
  } }],
})
const { ProjectWorkspace } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'))
const settle = () => new Promise(resolve => setImmediate(resolve))
const flatten = node => !node || typeof node !== 'object' ? [] : [node, ...(node.children ?? []).flatMap(child => Array.isArray(child) ? child.flatMap(flatten) : flatten(child))]

async function fixture(bound = false) {
  Object.assign(hooks, { states: [], refs: [], stateIndex: 0, refIndex: 0, first: true, effects: [] })
  const calls = [], opened = [], changes = []; let response = { state: 'available', bindingState: 'available', workspaceID: 'w1' }, picker
  const props = { project: { projectKey: 'p1' }, lease: 'synthetic',
    api: async (method, input) => { calls.push({ method, input }); return method === 'cloudWorkspaceState' ? { state: 'available', bindingState: bound ? 'available' : 'unbound', ...(bound ? {workspaceID:'w1'} : {}) } : method === 'cloudWorkspaceDisconnect' && response.state === 'available' ? { state: 'available', bindingState: 'unbound' } : response },
    openWorkspace: id => opened.push(id), changed: () => changes.push(true),
    useWorkspaces: select => select({ items: [{ workspaceId: 'w1', title: 'One', path: '/synthetic/one' }] }),
    renderFactorySlot: (_name, input) => { picker = input; return null },
  }
  let tree
  function render() { hooks.stateIndex = 0; hooks.refIndex = 0; tree = ProjectWorkspace(props); hooks.first = false }
  render(); for (const effect of hooks.effects) effect(); await settle(); render()
  return { calls, opened, changes,
    fail: value => { response = { state: value } },
    async choose() { flatten(tree).find(n => n.type === 'Button' && n.props['aria-haspopup'] === 'menu').props.onClick(); render(); assert.equal(picker.open, true); assert.ok(picker.anchorRef) },
    async pick(id) { picker.onPick(id); await settle(); render() },
    cancel() { picker.onClose(); render() },
    manage() { flatten(tree).find(n => n.type === 'Button' && n.props['aria-haspopup'] === 'menu').props.onClick(); render(); const menu = flatten(tree).find(n => n.type === 'Menu'); assert.equal(menu.props.open, true); menu.props.onSelect('unlink'); render() },
    async confirm() { const modal = flatten(tree).find(n => n.type === 'Modal'); assert.equal(modal.props.open, true); flatten(modal.props.footer).find(n => n.type === 'Button' && n.props.variant === 'primary').props.onClick(); await settle(); render() },
    cancelUnlink() { flatten(tree).find(n => n.type === 'Modal').props.onClose(); render() },
    dialogOpen: () => flatten(tree).find(n => n.type === 'Modal').props.open,
    alerts: () => flatten(tree).filter(n => n.props.role === 'alert').flatMap(n => n.children).join(' '),
  }
}

test('workspace selection is available without a draft and binding stays on preview', async () => {
  const f = await fixture(); await f.choose(); await f.pick('w1')
  assert.deepEqual(f.calls.map(x => x.method), ['cloudWorkspaceState', 'cloudWorkspaceConnect'])
  assert.equal(f.calls[1].input.workspaceID, 'w1'); assert.equal(f.changes.length, 1)
  assert.deepEqual(f.opened, [], 'binding must not navigate away from a pending draft')
})
test('cancelling workspace selection makes no binding or session changes', async () => {
  const f = await fixture(); await f.choose(); f.cancel()
  assert.deepEqual(f.calls.map(x => x.method), ['cloudWorkspaceState']); assert.equal(f.changes.length, 0)
})
test('ownership conflict is visible, leaves the preview in place and allows retry', async () => {
  const f = await fixture(); f.fail('workspace_already_linked'); await f.choose(); await f.pick('w1')
  assert.match(f.alerts(), /已关联其他云端项目/); assert.equal(f.changes.length, 0); assert.deepEqual(f.opened, [])
  await f.choose()
})


test('bound workspace menu can cancel unlink without mutating its grant', async () => {
  const f = await fixture(true); f.manage(); assert.equal(f.dialogOpen(), true); f.cancelUnlink()
  assert.equal(f.dialogOpen(), false); assert.equal(f.calls.length, 1); assert.equal(f.changes.length, 0)
})
test('confirmed unlink targets the displayed workspace only and permits a new selection', async () => {
  const f = await fixture(true); f.manage(); await f.confirm()
  assert.deepEqual(f.calls[1], { method: 'cloudWorkspaceDisconnect', input: { lease: 'synthetic', projectKey: 'p1', workspaceID: 'w1' } })
  assert.equal(f.changes.length, 1); assert.equal(f.dialogOpen(), false); assert.deepEqual(f.opened, [])
  await f.choose()
})
test('failed unlink keeps the dialog and association for a safe retry', async () => {
  const f = await fixture(true); f.fail('account_changed'); f.manage(); await f.confirm()
  assert.equal(f.dialogOpen(), true); assert.equal(f.changes.length, 0); assert.match(f.alerts(), /账号已变化/)
})
