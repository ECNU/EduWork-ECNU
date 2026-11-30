import React from 'react'
import { createRoot } from 'react-dom/client'
import { AnnouncementBar, Workbench, createPlatformStore } from '../src/client'
import { ICON_SYMBOLS } from '@deepseek-ai/dsh-client-ui-primitives'
let state: any = { state: 'available', scope: 'a'.repeat(64), lease: 'synthetic', applications: [{ target: 'diagram-lab', title: '流程图实验室', description: '服务端提供的名称' }], rows: [], received: performance.now() }
const listeners = new Set<() => void>(), calls: any[] = []
const store = { getSnapshot: () => state, subscribe(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn) }, refresh() {} }
const set = (patch: any) => { state = { ...state, ...patch }; listeners.forEach(fn => fn()) }
const row = (id: number, content: string, remainingMs = 600000) => ({ id, content, remainingMs, updatedAt: '2030-01-01T00:00:00Z' })
window.fixture = { calls, set, createPlatformStore, notices() { set({ rows: [row(1, '平台将于今晚进行维护，请提前保存工作。'), row(2, '这是一条合成公告，正文中的 <script> 不会执行。')], received: performance.now() }) }, expire() { set({ rows: [row(3, '这条公告即将到期', 500)], received: performance.now() }) }, update() { set({ rows: [{ ...row(1, '更新后的公告正文'), updatedAt: '2030-01-01T00:01:00Z' }], received: performance.now() }) } }
let opens = 0
const recovery = location.search.includes('recovery')
const api = async (method: string, input: any) => { calls.push({ method, input }); if (method === 'platformOpen') { opens++; return recovery ? opens === 1 ? { state: 'unavailable' } : { state: 'available', handle: 'synthetic-view' } : { state: 'authorization_required' } }; return { state: 'available' } }
createRoot(document.getElementById('root')!).render(<><svg style={{ position: 'absolute', width: 0, height: 0 }} aria-hidden="true"><defs dangerouslySetInnerHTML={{ __html: Object.entries(ICON_SYMBOLS).map(([id, markup]) => String(markup).replace('<svg ', `<symbol id="${id}" `).replace('</svg>', '</symbol>')).join('') }}/></svg>
  <aside className="fixture-sidebar"><strong>EduWork@ECNU</strong><p>新会话</p><p>技能</p><p>插件</p><p>更多</p><hr/><p>工作区</p><p>默认工作区</p></aside>
  <main className="fixture-main"><AnnouncementBar store={store}/><Workbench target="diagram-lab" store={store} api={api}/></main></>)
