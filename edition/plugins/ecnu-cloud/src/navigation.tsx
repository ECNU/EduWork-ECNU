import type { CloudDraft } from './continuation.js'
import { errorText } from './errors.js'
import { conversationEntries } from './conversation-entries.js'
import { ConversationRow } from './conversation-row.js'
import { projectStatus, ProjectStatusIcon } from './project-status.js'
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Tooltip, IconGlobeOutlineRegular, IconLinkOutlineRegular, IconChevronRightOutlineRegular, IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'

const empty = { active: null, lease: null, bindingsKnown: false, rows: [], projects: [], bindings: [], conversations: [], projectSessions: [], busy: false, error: '', projectError: '', route: null }
export function createCloudNavigation(api: any, watch: any, show: () => void) {
  const drafts = new Map<string, CloudDraft>()
  let state: any = empty, generation = 0, pending: Promise<void> | undefined, sequence = 0
  const listeners = new Set<() => void>()
  const set = (patch: any) => {
    if ('lease' in patch && patch.lease !== state.lease) drafts.clear()
    state = { ...state, ...patch }
    listeners.forEach(fn => fn())
  }
  async function refresh(force = false) {
    const g = generation
    if (pending) {
      if (!force) return pending
      // A refresh started before a link/unlink may return the old binding.
      await pending
      if (g !== generation) return
      if (pending) return pending
    }
    pending = (async () => {
      set({ busy: true, error: '', projectError: '' })
      try {
        const identity = await api('cloudState')
        if (g !== generation) return
        if (identity.state !== 'available') { set({ ...empty, error: errorText(identity.state) }); return }
        if (identity.lease !== state.lease) set({ ...empty, busy: true, lease: identity.lease })
        const lease = identity.lease
        const results = await Promise.allSettled([api('cloudList', { lease, page: 1 }), api('cloudProjects', { lease, refresh: force }), api('cloudWorkspaceBindings', { lease })])
        if (g !== generation || lease !== state.lease) return
        const [chats, projects, local] = results.map(r => r.status === 'fulfilled' ? r.value : { state: 'unavailable' })
        set({ rows: chats.state === 'available' ? chats.items : [], projects: projects.state === 'available' ? projects.projects : [],
          bindingsKnown: local.state === 'available', bindings: local.state === 'available' ? local.bindings : [], conversations: local.state === 'available' ? local.conversations ?? [] : [],
          projectSessions: local.state === 'available' ? local.projectSessions ?? [] : [],
          error: chats.state === 'available' ? '' : errorText(chats.state), projectError: projects.state === 'available' ? '' : errorText(projects.state) })
      } catch { if (g === generation) set({ error: errorText('unavailable') }) }
      finally { if (g === generation) { pending = undefined; set({ busy: false }) } }
    })()
    return pending
  }
  const stop = watch(async (reset: boolean) => {
    const g = generation
    let identity
    try { identity = reset ? null : await api('cloudState') } catch { identity = null }
    if (g !== generation) return
    if (!identity || identity.state !== 'available' || identity.lease !== state.lease) {
      generation++; pending = undefined; set(empty); void refresh()
    }
  })
  return {
    drafts, getSnapshot: () => state, subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) }, refresh,
    markActive(lease: string, kind: string, id?: string) {
      if (lease === state.lease) set({ active: { kind, id } })
    },
    go(kind: string, row?: any, extra?: any) { set({ route: { kind, row, ...extra, seq: ++sequence, lease: state.lease } }); show() },
    dispose() { drafts.clear(); generation++; stop(); listeners.clear() },
  }
}
export const useCloud = (store: any) => useSyncExternalStore(store.subscribe, store.getSnapshot)

function IconButton({ label, children, onClick, ...props }: any) {
  return <Tooltip label={label} side="right" delayMs={350} portal><button type="button" className="ecnu-cloud-icon" aria-label={label} onClick={e => { e.stopPropagation(); onClick?.() }} {...props}>{children}</button></Tooltip>
}
const previewLimit = 3
function PreviewHeading({ title, hint, expanded, toggle, allLabel, openAll }: any) {
  return <div className="ecnu-nav-section-heading">
    <button className="ecnu-nav-section" aria-label={hint ? `${title}，${hint}` : title} aria-expanded={expanded} onClick={toggle}><IconChevronRightOutlineRegular size={12} /><span>{title}</span>{hint && <span className="ecnu-nav-preview-count">{hint}</span>}</button>
    <button type="button" className="ecnu-nav-all" aria-label={allLabel} onClick={openAll}>{allLabel}</button>
  </div>
}
export function WorkspaceFlow({ wide, children }: any) {
  return <div style={{ display: 'contents' }} data-sidebar-workspace-flow={wide ? 'outer' : undefined}>{children}</div>
}
export function CloudSidebar({ wide, store, api, useWorkspaces, useSessions, usePanelInfo = (select: any) => select({ activePanelId: 'ecnu-cloud' }) }: any) {
  const state = useCloud(store), [open, setOpen] = useState(false), [sections, setSections] = useState({ chats: true, projects: true })
  const [expanded, setExpanded] = useState<Record<string, boolean>>({}), [details, setDetails] = useState<Record<string, any>>({})
  const workspaces = useWorkspaces((s: any) => s.items), sessions = useSessions((s: any) => s.byId), archived = useWorkspaces((s: any) => s.archivedSessionIds)
  const panel = usePanelInfo((s: any) => s.activePanelId)
  const currentSession = panel === null ? Object.entries(sessions).find(([, row]: any) => (row.retainedBy?.mainView ?? 0) > 0)?.[0] : undefined
  useEffect(() => { void store.refresh() }, [store])
  useEffect(() => { setDetails({}); setExpanded({}) }, [state.lease, state.projects])
  const dock = useRef<HTMLElement>(null), trigger = useRef<HTMLButtonElement>(null)
  const [room, setRoom] = useState(0)
  useEffect(() => { if (!wide) setOpen(false) }, [wide])
  useLayoutEffect(() => {
    if (!open || !dock.current) return
    const anchor = dock.current
    const measure = () => setRoom(Math.max(0, anchor.getBoundingClientRect().top - 62))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(document.body)
    const footer = anchor.closest('[data-slot="sidebar.footer.action"]')?.parentElement
    if (footer) observer.observe(footer)
    if (anchor.parentElement) observer.observe(anchor.parentElement)
    function outside(event: Event) { if (!anchor.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('resize', measure)
    }
  }, [open])
  const visit = (kind: string, row?: any, extra?: any) => { setOpen(false); store.go(kind, row, extra) }
  async function expand(project: any) {
    const key = project.projectKey, lease = state.lease
    setExpanded(old => ({ ...old, [key]: !old[key] }))
    if (details[key]?.state === 'available' || expanded[key]) return
    try { const result = await api('cloudProject', { lease, projectKey: key }); if (store.getSnapshot().lease === lease) setDetails(old => ({ ...old, [key]: result })) }
    catch { if (store.getSnapshot().lease === lease) setDetails(old => ({ ...old, [key]: { state: 'unavailable' } })) }
  }
  useLayoutEffect(() => {
    const active = document.activeElement
    if (!open || !active || !dock.current?.contains(active)) return
    const row = active.closest('.ecnu-nav-project')
    if (row && active.getAttribute('aria-expanded') === 'true') row.scrollIntoView({ block: 'nearest' })
  }, [open, expanded, details])
  const entries = (project: any = null) => conversationEntries({ cloudRows: project ? details[project.projectKey]?.conversations ?? [] : state.rows,
    bindings: state.conversations, workspaceBindings: state.bindings, projectSessions: state.projectSessions, workspaces, sessions, archived, project })
  const chatRow = (entry: any) => {
    const selected = panel === 'ecnu-cloud'
      ? state.active?.kind === 'conversation' && state.active.id === entry.cloud?.conversationID
      : !!currentSession && entry.sessionID === currentSession
    return <ConversationRow key={entry.key} entry={entry} compact selected={selected}
      open={(row: any) => row.kind === 'cloud' ? visit('conversation', row.cloud) : visit('local', row)}
      original={(row: any) => visit('conversation', row, { original: true })} />
  }
  const recentChats = entries().slice(0, previewLimit)
  const previewProjects = state.projects.filter((row: any) => row.projectID).slice(0, previewLimit)
  const sharedError = state.error && state.error === state.projectError && !state.rows.length && !state.projects.length
  return <><style>{navigationStyles}</style>{wide && <nav className="ecnu-nav" ref={dock} onKeyDownCapture={e => {
    if (open && e.key === 'Escape' && !e.shiftKey) {
      e.preventDefault(); e.stopPropagation(); setOpen(false); trigger.current?.focus()
    }
  }} aria-label="ChatECNU 会话与项目">
    <button type="button" ref={trigger} className="ecnu-nav-disclosure" aria-expanded={open} aria-controls={open ? 'ecnu-cloud-sidebar-content' : undefined} onClick={() => setOpen(value => !value)}>
      <IconGlobeOutlineRegular size={16} /><span className="ecnu-nav-brand">ChatECNU</span>
      <span className="ecnu-nav-summary">会话与项目</span>
      <span className="ecnu-nav-action">{open ? '收起' : '展开'}<IconChevronRightOutlineRegular size={14} className="ecnu-nav-chevron" /></span>
    </button>
    {open && <div id="ecnu-cloud-sidebar-content" className="ecnu-nav-content" style={{ maxHeight: room }}>
      <div className="ecnu-nav-heading"><strong>ChatECNU</strong>
        <IconButton label="刷新侧栏云端内容" aria-disabled={state.busy} onClick={() => { if (!state.busy) void store.refresh(true) }}><IconRefreshOutlineRegular size={15} /></IconButton></div>
      {state.busy && !state.lease && <p className="ecnu-nav-note" role="status">正在读取…</p>}
      {state.error && <div className="ecnu-nav-note" role="alert">{state.error}<button type="button" className="ecnu-nav-more" disabled={state.busy} onClick={() => void store.refresh(true)}>重新读取</button></div>}
      {state.lease && !sharedError && <><PreviewHeading title="会话" hint={recentChats.length ? `最近 ${recentChats.length} 条` : ''} expanded={sections.chats} toggle={() => setSections(v => ({ ...v, chats: !v.chats }))} allLabel="查看全部会话" openAll={() => visit('home')} />
        {sections.chats && <div className="ecnu-nav-section-body">{recentChats.map(chatRow)}</div>}
        <PreviewHeading title="项目" hint={previewProjects.length ? `预览 ${previewProjects.length} 项` : ''} expanded={sections.projects} toggle={() => setSections(v => ({ ...v, projects: !v.projects }))} allLabel="查看全部项目" openAll={() => visit('home', undefined, { tab: 'projects' })} />
        {sections.projects && <div className="ecnu-nav-section-body">{state.projectError && <div className="ecnu-nav-note" role="alert">{state.projectError}<button type="button" className="ecnu-nav-more" disabled={state.busy} onClick={() => void store.refresh(true)}>重新读取</button></div>}
          {previewProjects.map((project: any) => {
            const status = projectStatus(project, state.bindings, workspaces, state.bindingsKnown)
            const projectChats = entries(project), shownChats = projectChats.slice(0, previewLimit)
            return <div key={project.projectKey} className="ecnu-nav-project" data-project-status={status.kind}><div className="ecnu-nav-project-head"><button className="ecnu-cloud-icon" aria-label={`${expanded[project.projectKey] ? '收起' : '展开'}项目 ${project.title}`} aria-expanded={!!expanded[project.projectKey]} onClick={() => void expand(project)}><IconChevronRightOutlineRegular size={13} /></button>
              <Tooltip label={`${project.title} · ${status.label}`} side="right" delayMs={350} portal><button className="ecnu-nav-row" aria-label={project.title} aria-current={panel === 'ecnu-cloud' && state.active?.kind === 'project' && state.active.id === project.projectKey ? 'page' : undefined} onClick={() => visit('project', project)}><span className="ecnu-nav-label">{project.title}</span><ProjectStatusIcon status={status} size={14} /></button></Tooltip></div>
              {expanded[project.projectKey] && <div className="ecnu-nav-project-chats">
                {!details[project.projectKey] ? <p className="ecnu-nav-note">正在读取…</p> : details[project.projectKey].state !== 'available' ? <p className="ecnu-nav-note">读取失败，请打开项目重试。</p> : null}
                {details[project.projectKey]?.state === 'available' && shownChats.length > 0 && <div className="ecnu-nav-preview-note">{projectChats.length > previewLimit ? `最近 ${shownChats.length} 条会话` : `${shownChats.length} 条会话`}</div>}
                {shownChats.map(chatRow)}
                <button className="ecnu-nav-more" aria-label={`查看 ${project.title} 的全部会话与资料`} onClick={() => visit('project', project)}>查看全部会话与资料</button>
              </div>}
            </div>
          })}</div>}
      </>}
    </div>}
  </nav>}</>
}

// Local workspace and session rows always remain native. Only add provenance
// actions; cloud rows never replace or hide the workspace that owns the work.
export function CloudWorkspaceLink({ workspaceID, store }: any) {
  const state = useCloud(store), binding = state.bindings.find((b: any) => b.workspaceID === workspaceID)
  if (!binding) return null
  const project = state.projects.find((p: any) => p.projectKey === binding.projectKey)
  return <IconButton label={`已关联 ChatECNU 项目「${binding.title}」，查看云端会话和资料`} onClick={() => store.go(project ? 'project' : 'home', project, { tab: 'projects' })}><IconLinkOutlineRegular size={14} /></IconButton>
}
export function CloudSessionOrigin({ sessionId, store, useSessions }: any) {
  const state = useCloud(store), sessions = useSessions((s: any) => s.byId), binding = state.conversations.find((b: any) => b.sessionID === sessionId)
  if (!binding) return null
  const row = { conversationID: binding.conversationID, title: sessions[sessionId]?.title || 'ChatECNU 会话', projectID: binding.projectID }
  return <IconButton label="来自 ChatECNU，查看云端原会话" onClick={() => store.go('conversation', row, { original: true })}><IconGlobeOutlineRegular size={14} /></IconButton>
}
export function ProjectContext({ sessionId, useWorkspaces, store }: any) {
  const state = useCloud(store), workspaces = useWorkspaces((s: any) => s.items)
  const workspace = workspaces.find((w: any) => w.sessionIds.includes(sessionId)), binding = state.bindings.find((b: any) => b.workspaceID === workspace?.workspaceId)
  if (!binding) return null
  const project = state.projects.find((p: any) => p.projectKey === binding.projectKey)
  return <Tooltip label="此工作区可检索关联的 ChatECNU 项目资料，点击查看" side="bottom" delayMs={350} portal><button className="ecnu-project-context" onClick={() => store.go(project ? 'project' : 'home', project, { tab: 'projects' })}><IconLinkOutlineRegular size={14} />{binding.title}</button></Tooltip>
}
export const navigationStyles = `
/* The RC3 footer slot uses display:contents. Keep the account and update action on one line. */
:has(>[data-slot="sidebar.footer.action"]>.ecnu-nav){display:grid;grid-template-columns:minmax(0,1fr) auto}
.ecnu-nav{position:relative;grid-column:1/-1;order:-1;box-sizing:border-box;width:100%;min-width:0;container-type:inline-size;padding:6px 0 4px;font-size:inherit;color:var(--dsw-alias-label-primary,inherit);--nav-line:var(--dsw-alias-border-l2,#8883);--nav-muted:var(--dsw-alias-label-secondary,#67605e);--nav-hover:var(--dsw-alias-interactive-bg-hover,#8881)}
.ecnu-nav *{box-sizing:border-box}
.ecnu-nav-disclosure{width:100%;display:flex;align-items:center;gap:var(--dsh-sidebar-label-gap,6px);height:40px;border:0;border-radius:9px;padding:0 8px 0 var(--dsh-sidebar-row-padding,12px);background:transparent;color:inherit;font:inherit;white-space:nowrap;cursor:pointer}
.ecnu-nav-brand{font-weight:550;font-size:14px}
.ecnu-nav-summary{font-size:12px;color:var(--nav-muted)}
.ecnu-nav-action{margin-left:auto;display:inline-flex;align-items:center;gap:2px;padding:4px 5px 4px 8px;border:1px solid var(--nav-line);border-radius:7px;background:var(--dsw-alias-bg-layer-1,#fff);font-size:12px;font-weight:500;line-height:16px}
.ecnu-nav-chevron{transform:rotate(-90deg)}
.ecnu-nav-disclosure[aria-expanded=true] .ecnu-nav-chevron{transform:rotate(90deg)}
.ecnu-nav-disclosure[aria-expanded=true],.ecnu-nav-disclosure:hover{background:var(--nav-hover)}
.ecnu-nav-disclosure:hover .ecnu-nav-action,.ecnu-nav-disclosure:focus-visible .ecnu-nav-action{border-color:currentColor}
@container (width < 226px){.ecnu-nav-summary{display:none}}
.ecnu-nav-heading{display:flex;justify-content:space-between;align-items:center;padding:0 4px 4px 8px}
.ecnu-nav-content{position:absolute;inset-inline:3px;bottom:100%;z-index:8;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:8px;background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:0 4px 20px #23100c14,0 1px 4px #23100c09;border-radius:14px;border:1px solid var(--nav-line)}
.ecnu-nav-section-heading{border-top:1px solid var(--nav-line);padding:5px 0 2px}
.ecnu-nav-section-body{padding:0 0 5px}
.ecnu-nav-section-heading{display:flex;align-items:center;gap:2px}.ecnu-nav-section-heading>.ecnu-nav-section{flex:1;min-width:0}.ecnu-nav-section{display:flex;align-items:center;gap:5px;background:none;border:0;color:inherit;text-align:left;font-size:13px;font-weight:550;padding:7px 3px;cursor:pointer;white-space:nowrap}.ecnu-nav-preview-count{font-size:11px;font-weight:400;color:var(--nav-muted)}.ecnu-nav-all{flex:none;min-height:28px;padding:4px 6px;border:0;border-radius:5px;background:none;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;white-space:nowrap;cursor:pointer}.ecnu-nav-all:hover{background:var(--dsw-alias-interactive-bg-hover,#8881);text-decoration:underline;text-underline-offset:3px}.ecnu-nav-preview-note{padding:5px 8px 2px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.ecnu-nav svg{flex:none}.ecnu-nav-content button[aria-expanded="true"]>svg:first-child{transform:rotate(90deg)}.ecnu-nav-row{display:flex;width:100%;align-items:center;gap:7px;border:0;background:transparent;color:inherit;padding:7px 8px;text-align:left;border-radius:7px;cursor:pointer;min-width:0;font:inherit}
.ecnu-nav-row[aria-current="page"],.ecnu-nav-row:hover,.ecnu-nav-more:hover,.ecnu-nav-disclosure:hover,.ecnu-cloud-icon:hover{background:var(--dsw-alias-interactive-bg-hover,#8881)}.ecnu-nav-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}.ecnu-nav-more{border:0;background:none;color:var(--dsw-alias-label-secondary);font-size:12px;padding:7px 8px;cursor:pointer;border-radius:6px}
.ecnu-nav-note{font-size:12px;color:var(--dsw-alias-label-secondary);padding:0 8px;line-height:1.6}.ecnu-nav-project-head{display:flex;align-items:center}.ecnu-cloud-icon{display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:5px;background:none;color:var(--dsw-alias-label-secondary);cursor:pointer;width:26px;height:28px;flex:none;padding:0}.ecnu-cloud-icon:disabled,.ecnu-cloud-icon[aria-disabled=true]{opacity:.45;cursor:default}.ecnu-nav-project-chats{margin-left:16px;padding-left:6px;border-left:1px solid var(--dsw-alias-border-l2,#8883)}
.ecnu-nav-chat{display:flex;align-items:center}.ecnu-nav-chat>.ecnu-nav-row{flex:1}.ecnu-nav-project-head>.ecnu-nav-row{flex:1}
.ecnu-nav button:focus-visible,.ecnu-cloud-icon:focus-visible,.ecnu-project-context:focus-visible{outline:2px solid currentColor;outline-offset:1px}.ecnu-project-context{display:inline-flex;align-items:center;gap:5px;font-size:12px;background:transparent;border:1px solid var(--dsw-alias-border-l2,#8883);border-radius:7px;color:inherit;padding:4px 8px;cursor:pointer}

@media(max-height:560px){
  .ecnu-nav-content{padding:5px 8px}
  .ecnu-nav-content .ecnu-nav-row{padding-block:4px;min-height:28px}
  .ecnu-nav-content .ecnu-nav-section-heading{padding:0}
  .ecnu-nav-content .ecnu-nav-section{padding-block:4px}
  .ecnu-nav-content .ecnu-nav-section-body{padding-bottom:2px}
  .ecnu-nav-content .ecnu-nav-heading{padding-bottom:1px}
}
`
