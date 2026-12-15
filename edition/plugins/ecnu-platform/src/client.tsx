import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Button, Tooltip, IconCloseOutlineRegular, IconInfoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import contribution from '../lib/typert.remote-client.js'
import { styles } from './styles'
import { DiagnosticAction } from './diagnostic-action'
import { createWorkbenchBridge } from './workbench-bridge.mjs'

export function AppIcon({ size = 16 }: any) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>
  </svg>
}
const empty: any = { state: 'loading', rows: [], applications: [], received: 0 }
export function createPlatformStore(api: any, environment: any = window) {
  let state = empty, generation = 0, disposed = false, pending: any, timer: any
  const listeners = new Set<() => void>()
  const publish = (next: any) => { state = next; listeners.forEach(listener => listener()) }
  const refresh = async (force = false) => {
    if (disposed || pending) return pending
    const current = generation
    pending = (async () => {
      try {
        const account = await api('platformState')
        if (disposed || current !== generation) return
        if (account.state !== 'available') { publish({ ...empty, ...account }); return }
        if (state.lease !== account.lease) publish({ ...empty, ...account })
        const same = () => !disposed && current === generation && state.lease === account.lease
        await Promise.all([
          api('platformStudios', { lease: account.lease, refresh: force }).then((catalog: any) => {
            if (same()) publish({ ...state, applications: catalog.applications ?? [], catalogState: catalog.state })
          }).catch(() => { if (same()) publish({ ...state, catalogState: 'unavailable' }) }),
          api('platformAnnouncements', { lease: account.lease, refresh: force }).then((notices: any) => {
            if (same()) publish({ ...state, rows: notices.rows ?? [], noticeState: notices.state, received: performance.now() })
          }).catch(() => {}),
        ])
      } catch { /* Retain only the in-memory, still-valid announcement snapshot. */ }
      finally { if (!disposed && current === generation) { pending = null; clearTimeout(timer); timer = setTimeout(() => void refresh(), 60000) } }
    })()
    return pending
  }
  const focus = () => { void refresh(true) }
  environment.addEventListener('focus', focus)
  return { subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener) }, getSnapshot: () => state,
    refresh, reset() { generation++; pending = null; publish(empty); void refresh() },
    // Credential rotation is not logout. Ignore older requests, then reconcile
    // the Host lease without unregistering a still-authorized native page.
    reconcileIdentity() { generation++; pending = null; void refresh(true) },
    dispose() { disposed = true; generation++; clearTimeout(timer); environment.removeEventListener('focus', focus); listeners.clear() } }
}
export function AnnouncementBar({ store, storage = window.localStorage }: any) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot), [clock, tick] = useState(0), [expanded, expand] = useState(false), [closed, setClosed] = useState<string[]>([])
  const key = state.scope ? `eduwork.platform.dismissed.v1.${state.scope}` : ''
  useEffect(() => { try { const value = JSON.parse(storage.getItem(key) ?? '[]'); setClosed(Array.isArray(value) ? value.filter(v => typeof v === 'string').slice(-1000) : []) } catch { setClosed([]) }; expand(false) }, [key, storage])
  useEffect(() => { if (!state.rows.length) return; const timer = setInterval(() => tick(value => value + 1), 1000); return () => clearInterval(timer) }, [state.rows.length])
  const elapsed = Math.max(0, performance.now() - state.received)
  const rows = state.rows.filter((row: any) => row.remainingMs > elapsed && !closed.includes(`${row.id}:${row.updatedAt}`))
  if (!rows.length) return null
  const dismiss = (row: any) => { const next = [...closed, `${row.id}:${row.updatedAt}`].slice(-1000); setClosed(next); try { storage.setItem(key, JSON.stringify(next)) } catch {} }
  return <aside className="ecnu-announcements" aria-label="ChatECNU 公告"><style>{styles}</style>
    {(expanded ? rows : rows.slice(0, 1)).map((row: any) => <div className="ecnu-announcement" key={`${row.id}:${row.updatedAt}`} role="status">
      <IconInfoOutlineRegular size={16}/><div className="ecnu-announcement-content">{row.content}</div>
      {!expanded && rows.length > 1 && <button className="ecnu-announcement-more" onClick={() => expand(true)}>共 {rows.length} 条</button>}
      <Tooltip label="关闭这条公告" portal><button className="ecnu-announcement-close" aria-label="关闭这条公告" onClick={() => dismiss(row)}><IconCloseOutlineRegular size={16}/></button></Tooltip>
    </div>)}
    {expanded && rows.length > 1 && <button className="ecnu-announcement-collapse" onClick={() => expand(false)}>收起公告</button>}
  </aside>
}
const errors: any = { loading: '正在连接…', not_connected: '请先从左下角登录学校账号。', authorization_required: '请重新登录学校账号后重试。', desktop_required: '请使用支持内嵌工作台的 EduWork 桌面版。', disabled: '此工作台尚未启用。', unavailable: '暂时无法连接工作台，请重试。', closed: '工作台已关闭，可重新打开。', access_denied: '当前账号或客户端不能使用此服务，请联系平台管理员。', handshake_expired: '连接已失效，请重新打开工作台。', invalid_request: '工作台连接参数不被服务端接受。' }
export function Workbench({ target, store, api, login, visible = true, onClosed }: any) {
  const account = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const studio = account.applications.find((row: any) => row.target === target), title = studio?.title ?? 'Studio'
  const [result, setResult] = useState<any>({ state: 'loading' }), [attempt, retry] = useState(0), [recovering, setRecovering] = useState(false)
  const recoveries = useRef(0)
  const surface = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let cancelled = false
    if (!visible || account.state === 'loading') return
    setResult({ state: 'loading' })
    if (!account.lease) { setResult({ state: 'not_connected' }); return }
    if (!studio) { setResult({ state: account.catalogState === 'unavailable' ? 'unavailable' : 'disabled' }); return }
    void api('platformOpen', { lease: account.lease, target }).then((value: any) => { if (!cancelled) setResult(value) }).catch(() => { if (!cancelled) setResult({ state: 'unavailable' }) })
    return () => { cancelled = true }
  }, [target, account.lease, account.state, !!studio, attempt, visible])
  useEffect(() => {
    if (result.state === 'closed') { onClosed?.(); return }
    if (!visible || !['unavailable', 'handshake_expired'].includes(result.state) || recoveries.current >= 1) return
    recoveries.current++; setRecovering(true)
    const timer = setTimeout(() => { setRecovering(false); retry(value => value + 1) }, 1500)
    return () => { clearTimeout(timer); setRecovering(false) }
  }, [result.state, visible])
  useEffect(() => { recoveries.current = 0 }, [account.lease])
  useEffect(() => {
    const element = surface.current, handle = result.handle, lease = account.lease
    if (!element || !handle || !lease || !visible) return
    let stopped = false, last = '', pending = false, again = false
    const update = async () => {
      if (stopped) return
      if (pending) { again = true; return }
      const rect = element.getBoundingClientRect()
      // CSS geometry is converted by Electron's content zoom, independently of display DPI.
      const bounds = { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      const obstruction = document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')
      const visible = document.visibilityState === 'visible' && !obstruction && rect.width > 0 && rect.height > 0
      const signature = JSON.stringify({ bounds, visible })
      if (signature === last) return
      last = signature; pending = true
      try { const value = await api('platformLayout', { lease, handle, bounds, visible }); if (!stopped && !['available', 'stale'].includes(value.state)) setResult({ state: value.state }) }
      catch { last = '' }
      finally { pending = false; if (again) { again = false; void update() } }
    }
    const resize = new ResizeObserver(() => void update()), mutations = new MutationObserver(() => void update())
    resize.observe(element); mutations.observe(document.body, { childList: true, subtree: true })
    const sync = () => void update(); window.addEventListener('resize', sync); document.addEventListener('visibilitychange', sync); window.addEventListener('scroll', sync, true)
    const timer = setInterval(() => { last = ''; sync() }, 1000); sync()
    return () => { stopped = true; clearInterval(timer); resize.disconnect(); mutations.disconnect(); window.removeEventListener('resize', sync); window.removeEventListener('scroll', sync, true); document.removeEventListener('visibilitychange', sync)
      void api('platformLayout', { lease, handle, bounds: { x: 0, y: 0, width: 0, height: 0 }, visible: false }).catch(() => {}) }
  }, [result.handle, account.lease, visible])
  return <section className="ecnu-workbench"><style>{styles}</style>
    <div ref={surface} className="ecnu-workbench-surface" aria-label={`${title}内容`}>
      {!result.handle && <div className="ecnu-workbench-state" role="status"><AppIcon size={32}/><p>{recovering ? '正在恢复连接…' : errors[result.state] ?? errors.unavailable}</p>
        {['not_connected', 'authorization_required'].includes(result.state) && login && <Button onClick={login}>学校登录</Button>}
        {!recovering && ['unavailable', 'handshake_expired'].includes(result.state) && recoveries.current >= 1 && <Button variant="ghost" onClick={() => { recoveries.current = 0; retry(value => value + 1); void store.refresh(true) }}>重试</Button>}
      </div>}
    </div></section>
}
function WorkbenchTab({ target, store, bridge, useTabInfo }: any) {
  const catalog = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const title = catalog.applications.find((row: any) => row.target === target)?.title ?? 'Studio'
  const { tab } = useTabInfo()
  const token = useRef({ target, id: tab.id }).current
  const owner = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot)
  const foreground = tab.visible && owner === token
  useEffect(() => { if (tab.visible) bridge.claim(token); else bridge.release(token); return () => bridge.release(token) }, [tab.visible, bridge, token])
  const api = useRef((method: string, input: any) => bridge.call(token, method, input)).current
  return <div className="ecnu-workbench-tab"><style>{styles}</style>
    <Workbench target={target} store={store} api={api} visible={foreground} onClosed={() => tab.actions.close()}/>
    {tab.visible && owner !== token && <div className="ecnu-workbench-transfer"><Button variant="ghost" onClick={() => bridge.claim(token)}>在此显示{title}</Button></div>}
  </div>
}

export const inject = ['slots', 'remote', 'sidebarRight', 'sidebarRightTabs']
export async function apply(ctx: any) {
  const unmount = await ctx.remote.$mount(contribution)
  const registration = ctx.inject(['remote.ecnuPlatform'], (inner: any) => {
    const api = async (method: string, input?: any) => { const result = await inner.remote.ecnuPlatform[method](...(input ? [input] : [])); if (!result.ok) throw Error('Platform request failed'); return result.value }
    const store = createPlatformStore(api); void store.refresh()
    const off = inner.remote.$on('credentials/reference-updated', () => store.reconcileIdentity())
    inner.on('connection/reset', () => store.reset())
    inner.effect(() => () => { off(); store.dispose() })
    // Optional extension: older About pages have no such slot and retain local export.
    const slot = 'settings.about.diagnostics.actions'
    inner.slots.inject(slot, () => inner.slots.register({ name: slot, id: 'ecnu-report',
      inject: () => ({ store, submit: (input: any) => api('platformDiagnostics', input) }) }, DiagnosticAction))
    const kinds = new Set<string>()
    const bridge = createWorkbenchBridge(api, (target: string) => inner.sidebarRight.openTabs.getSnapshot().some((tab: any) => tab.kind === `ecnu-${target}`))
    const offTabs = inner.sidebarRight.openTabs.subscribe(() => bridge.reconcile(kinds))
    inner.effect(() => () => { offTabs(); bridge.dispose() })
    inner.slots.inject('main.top', () => inner.slots.register({ name: 'main.top', id: 'ecnu-announcements', inject: () => ({ store }) }, AnnouncementBar))
    const registrations = new Map<string, any>()
    const sync = () => {
      const entries = store.getSnapshot().applications
      const available = new Set(entries.map((row: any) => row.target))
      for (const [target, registration] of registrations) {
        if (!available.has(target)) { registration.body(); registration.type(); registrations.delete(target); kinds.delete(target); bridge.drop(target) }
      }
      entries.forEach((entry: any, index: number) => {
        const target = entry.target, id = `ecnu-${target}`, signature = JSON.stringify([entry, index])
        const previous = registrations.get(target)
        if (previous?.signature === signature) return
        previous?.type()
        const type = inner.sidebarRightTabs.register({ id, kind: id, keepMounted: true,
          title: () => entry.title, guide: [{ id: 'open', order: 35 + index / 100,
            title: () => entry.title, description: () => entry.description, icon: AppIcon }] })
        const body = previous?.body ?? inner.slots.register({ name: 'sidebar.right.pane.tab', key: id, inject: () => ({ target, store, bridge }) }, WorkbenchTab)
        registrations.set(target, { body, type, signature }); kinds.add(target)
      })
    }
    const offStore = store.subscribe(sync); sync()
    inner.effect(() => () => { offStore(); for (const registration of registrations.values()) { registration.body(); registration.type() } })
  })
  return async () => { await registration.dispose(); await unmount() }
}
