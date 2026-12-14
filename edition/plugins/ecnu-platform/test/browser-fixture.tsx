import React from 'react'
import { DiagnosticAction } from '../src/diagnostic-action'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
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
const diagnostic = location.search.includes('diagnostic')
const submit = async (input: any) => {
  calls.push({ method: 'report', input })
  if (input.action === 'inspect') return state.denied ? { state: 'authorization_required' } : { state: 'ready', lease: state.lease, handle: 'synthetic-handle' }
  if (input.action === 'send') return { state: 'unavailable', pending: true }
  if (input.action === 'discard') return { state: 'discarded' }
  return { state: 'checking', reportID: 'TEST-001' }
}
if (diagnostic) state = { ...state, diagnosticReports: true }
createRoot(document.getElementById('root')!).render(<><svg style={{ position: 'absolute', width: 0, height: 0 }} aria-hidden="true"><defs dangerouslySetInnerHTML={{ __html: Object.entries(ICON_SYMBOLS).map(([id, markup]) => String(markup).replace('<svg ', `<symbol id="${id}" `).replace('</svg>', '</symbol>')).join('') }}/></svg>
  {diagnostic ? <main style={{ padding: 28, margin: '0 auto', width: '100%', maxWidth: 760, boxSizing: 'border-box' }}>
    <h2>关于</h2><h3>EduWork@ECNU</h3><p>0.4.16　·　Windows</p>
    <section style={{ marginTop: 24, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
      <div>故障诊断<p style={{ fontSize: 13 }}>导出本地诊断包，或向学校提交问题。</p></div>
      <div style={{ display: 'flex', gap: 8 }}><Button variant="outline">导出诊断</Button><DiagnosticAction store={store} submit={submit}/></div>
    </section>
  </main> : <><aside className="fixture-sidebar"><strong>EduWork@ECNU</strong><p>新会话</p><p>技能</p><p>插件</p><p>更多</p><hr/><p>工作区</p><p>默认工作区</p></aside>
  <main className="fixture-main"><AnnouncementBar store={store}/><Workbench target="diagram-lab" store={store} api={api}/></main></>}</>)
