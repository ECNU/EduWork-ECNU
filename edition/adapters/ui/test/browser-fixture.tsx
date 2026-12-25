import React from 'react'
import * as ReactRuntime from 'react'
import * as ReactDOM from 'react-dom'
import * as ReactJSX from 'react/jsx-runtime'
import * as Cordis from '@deepseek-ai/cordis'
import * as Store from '@deepseek-ai/dsh-client-store'
import * as Primitives from '@deepseek-ai/dsh-client-ui-primitives'
import * as Renderer from '@deepseek-ai/dsh-client-ui-renderer/src/client/index.ts'
import * as Sidebar from '@deepseek-ai/dsh-client-ui-sidebar/src/client/index.ts'

const browser = window as any
const modules: Record<string, any> = {
  react: ReactRuntime, 'react/jsx-runtime': ReactJSX, 'react-dom': ReactDOM,
  '@deepseek-ai/cordis': Cordis, '@deepseek-ai/dsh-client-store': Store,
  '@deepseek-ai/dsh-client-ui-primitives/client': Primitives,
}
browser.__ModuleLoader__ = { load({ id, factory }: any) {
  if (modules[id]) throw Error('Duplicate module: ' + id)
  modules[id] = factory((name: string) => { if (!modules[name]) throw Error('Missing fixture module: ' + name); return modules[name] })
} }
const observable = <T,>(value: T) => Store.createSnapshotStore(value)
const session = { id: 'synthetic-session', title: 'Local conversation', cwd: '/synthetic/project', blank: false,
  updatedAt: 1000, createdAt: 1000, retainedBy: { mainView: 1 }, projectionValues: {}, parentId: undefined }
const sessions = observable({ phase: 'ready', state: 'ready', ids: [session.id], byId: { [session.id]: session }, projectionsBySession: {} })
const workspaces = observable({ phase: 'ready', state: 'ready', items: [{ workspaceId: 'synthetic-workspace', title: 'Local workspace',
  path: '/synthetic/project', sessionIds: [session.id], createdAt: '2026-01-01T00:00:00Z' }], pinnedSessionIds: [], archivedSessionIds: [] })
const allowed = observable(true), emptyStatus = observable(new Map()), noMenu = observable(null), shortcuts = observable([])
const ctx: any = new Cordis.Context()
const dictionaries = new Map<string, any>(), shortcutIDs = new Set<string>(), menuIDs = new Set<string>()
const revision = { revision: 0 }
const locale = {
  getSnapshot: () => revision, subscribe: () => () => {},
  bind: (namespace: string) => (key: string, values: any = {}) => {
    let text = dictionaries.get(namespace)?.[key] ?? key
    if (typeof text !== 'string') text = key
    return text.replace(/\{([^}]+)\}/gu, (_: string, name: string) => String(values[name] ?? name))
  },
  register: (namespace: string, values: any) => { dictionaries.set(namespace, values.en); return () => dictionaries.delete(namespace) },
}
const registerUnique = (set: Set<string>, row: any) => {
  if (set.has(row.id)) throw Error('Duplicate service registration: ' + row.id)
  set.add(row.id); return () => set.delete(row.id)
}
const named = (name: string, module: any) => ({ ...module, name })
let layoutFiber: any, workspaceFiber: any, schoolFiber: any, unmount: any
const schoolPlugin = { name: 'synthetic-school-slots', inject: ['slots'], apply(inner: any) {
  inner.slots.inject('main.top', () => inner.slots.register({ name: 'main.top', id: 'synthetic-notice' },
    () => <aside data-testid="announcement">Synthetic announcement</aside>))
  inner.slots.inject('sidebar.workspaces.content', () => inner.slots.register({ name: 'sidebar.workspaces.content', id: 'synthetic-cloud' },
    ({ children, wide }: any) => <div data-testid="workspace-wrapper" data-wide={String(wide)} data-sidebar-workspace-flow={wide ? 'outer' : undefined}>
      {children}{wide && <div data-testid="cloud-content">{Array.from({ length: 40 }, (_, index) => <div style={{ height: 30 }} key={index}>Synthetic cloud item {index + 1}</div>)}</div>}
    </div>))
  inner.slots.inject('sidebar.workspaces.group.actions', () => inner.slots.register({ name: 'sidebar.workspaces.group.actions', id: 'synthetic-binding' },
    ({ workspaceID }: any) => <button data-testid="workspace-binding" data-workspace={workspaceID} onClick={event => event.stopPropagation()}>Bound project</button>))
} }
const counts = () => Object.fromEntries(['root', 'sidebar', 'sidebar.workspaces', 'main.top', 'sidebar.workspaces.content', 'sidebar.workspaces.group.actions']
  .map(name => [name, ctx.slots.entries(name).length]))
async function start() {
  ctx.provide('modules', { activeRecords: () => [], subscribeModules: () => () => {} })
  ctx.provide('uiSession', { sessionStatus: emptyStatus })
  ctx.provide('uiSession.sessionStatus', Object.assign(emptyStatus, { readingReady: allowed }))
  ctx.provide('locale', locale)
  ctx.provide('theme', { getTheme: () => ({ active: { colorScheme: 'light', tokens: {} }, preference: 'light',
    fontSizes: { text: 14, code: 13, terminal: 13 }, fontFamilies: { text: '', code: '', terminal: '' } }) })
  ctx.provide('shortcuts', { catalog: shortcuts, register: (row: any) => registerUnique(shortcutIDs, row) })
  ctx.provide('contextMenus', { opener: noMenu, register: (row: any) => registerUnique(menuIDs, { id: row.target + '/' + row.id }) })
  ctx.provide('sessions', { list: sessions, searchResultLimit: 50, search: async () => ({ ok: true, value: [] }),
    create: async () => session.id, refreshProjections: async () => {}, subagentAddress: () => undefined,
    retain: (id: string) => ({ sessionId: id, release() {} }) })
  ctx.provide('workspaces', { list: workspaces })
  ctx.provide('remote', { $host: { home: '/synthetic', platform: 'linux' }, directoryPicker: {} })
  ctx.provide('remote.directoryPicker', {})
  ctx.provide('remoteAccess', { source: () => allowed })
  await ctx.plugin(named('official-renderer', Renderer))
  ctx.slots.installLocale(locale)
  const absentSession = observable({ key: undefined, hooks: {}, keyedHooks: {}, props: {} })
  ctx.slots.installScope('session', { current: absentSession, bindingSource: () => absentSession })
  ctx.slots.provideRoot({ hooks: { sessions, sessionStatus: emptyStatus },
    keyedHooks: { sessionAccess: () => allowed, remoteAccess: () => allowed }, props: { useContextMenu: () => ({ getTriggerProps: () => ({}) }) } })
  layoutFiber = await ctx.plugin(named('school-layout', modules['@chatecnu-work/dsh-ecnu-ui-layout']))
  workspaceFiber = await ctx.plugin(named('school-workspace', modules['@chatecnu-work/dsh-ecnu-ui-workspace']), { recentViewLimit: observable(10) })
  await ctx.plugin(named('official-sidebar', Sidebar))
  await ctx.plugin({ name: 'synthetic-main', inject: ['slots'], apply(inner: any) {
    inner.slots.inject('main', function* () {
      yield inner.slots.register({ name: 'main', key: 'conversation' }, () => <main data-testid="original-main">Original conversation panel</main>)
      yield inner.slots.register({ name: 'main', key: 'synthetic-other' }, () => <main data-testid="other-main">Other panel</main>)
    })
  } })
  schoolFiber = await ctx.plugin(schoolPlugin)
  unmount = ctx.uiRenderer.mount(document.getElementById('root'))
  browser.fixture.ready = true
}
browser.fixture = { start, ready: false, counts,
  selectPanel: (id: string | null) => ctx.layout.selectPanel(id),
  toggleSidebar: () => ctx.layout.toggleSidebar(),
  async removeSchool() { await schoolFiber.dispose() },
  async addSchool() { schoolFiber = await ctx.plugin(schoolPlugin) },
  async cycleWorkspace() {
    await workspaceFiber.dispose()
    const unloaded = counts()
    workspaceFiber = await ctx.plugin(named('school-workspace', modules['@chatecnu-work/dsh-ecnu-ui-workspace']), { recentViewLimit: observable(10) })
    return unloaded
  },
  async cycleLayout() {
    // RC5 intentionally rejects a mounted application without a root owner.
    // Exercise Cordis dependency cleanup between complete renderer mounts.
    unmount()
    await layoutFiber.dispose()
    const unloaded = counts()
    layoutFiber = await ctx.plugin(named('school-layout', modules['@chatecnu-work/dsh-ecnu-ui-layout']))
    unmount = ctx.uiRenderer.mount(document.getElementById('root'))
    return unloaded
  },
  dispose() { unmount?.() },
}
