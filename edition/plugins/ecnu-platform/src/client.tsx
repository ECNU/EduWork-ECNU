import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { Tooltip, IconCloseOutlineRegular, IconInfoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import contribution from '../lib/typert.remote-client.js'
import { styles } from './styles'
const empty: any = { state: 'loading', rows: [], received: 0 }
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
export const inject = ['slots', 'remote']
export async function apply(ctx: any) {
  const unmount = await ctx.remote.$mount(contribution)
  const registration = ctx.inject(['remote.ecnuPlatform'], (inner: any) => {
    const api = async (method: string, input?: any) => { const result = await inner.remote.ecnuPlatform[method](...(input ? [input] : [])); if (!result.ok) throw Error('Platform request failed'); return result.value }
    const store = createPlatformStore(api); void store.refresh()
    const off = inner.remote.$on('credentials/reference-updated', () => store.reset())
    inner.on('connection/reset', () => store.reset())
    inner.effect(() => () => { off(); store.dispose() })
    inner.slots.inject('main.top', () => inner.slots.register({ name: 'main.top', id: 'ecnu-announcements', inject: () => ({ store }) }, AnnouncementBar))
  })
  return async () => { await registration.dispose(); await unmount() }
}
