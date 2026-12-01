import React, { useEffect, useRef, useState } from 'react'
import { Button, Menu, Modal, IconLinkOutlineRegular, IconChevronDownOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { workspaceDisplayTitle } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'

const messages: Record<string, string> = {
  workspace_already_linked: '这个工作区已关联其他云端项目，请选择另一个或新建工作区。',
  project_already_linked: '这个项目已经关联工作区，请刷新关联状态后打开。',
  missing_workspace: '关联的工作区已移除。可先解除关联，再选择工作区。',
  missing_directory: '工作区目录暂不可用。请恢复目录，或解除关联后重新选择。',
  account_changed: '学校账号已变化，请重新打开项目。', permission_denied: '当前账号暂时无法读取这个项目。',
  rate_limited: '项目查询较多，请稍后重试。',
}
const errorText = (state: string) => messages[state] ?? '暂未完成关联，请重试。已创建的本地工作区会保留。'
export function ProjectWorkspace({ project, lease, api, renderFactorySlot, useWorkspaces, conversationID, changed, disabled = false, onError }: any) {
  const workspaces = useWorkspaces((state: any) => state.items)
  const [binding, setBinding] = useState<any>(null), [busy, setBusy] = useState(false), [picker, setPicker] = useState(false), [error, setLocalError] = useState('')
  const [menu, setMenu] = useState(false), [confirmUnlink, setConfirmUnlink] = useState(false)
  const active = useRef(true), request = useRef<AbortController | null>(null), anchor = useRef<HTMLButtonElement>(null)
  const setError = (message: string) => { setLocalError(message); onError?.(message) }
  const current = (controller: AbortController) => active.current && request.current === controller && !controller.signal.aborted
  const input = { lease, projectKey: project.projectKey ?? binding?.projectKey }
  async function refresh(notify = false) {
    const controller = new AbortController(); request.current?.abort(); request.current = controller
    setError('')
    try {
      let projectKey = project.projectKey
      if (!projectKey && conversationID) {
        const destination = await api('cloudDestination', { lease, conversationID }, controller.signal)
        if (!current(controller)) return
        if (destination.state !== 'available') { setError(errorText(destination.state)); return }
        projectKey = destination.projectKey
      }
      if (!projectKey) { setError('项目关联暂未读取完整，请稍后刷新重试。'); return }
      const value = await api('cloudWorkspaceState', { lease, projectKey }, controller.signal)
      if (current(controller)) { if (value.state !== 'available') setError(errorText(value.state)); else { setBinding({ ...value, projectKey }); if (notify) changed?.() } }
    }
    catch { if (current(controller)) setError(errorText('unavailable')) }
  }
  useEffect(() => { active.current = true; void refresh(); return () => { active.current = false; request.current?.abort() } }, [])
  async function connect(workspaceID: string) {
    if (busy || disabled || !input.projectKey) return
    setPicker(false); setBusy(true); setError('')
    const controller = new AbortController(); request.current?.abort(); request.current = controller
    try {
      const value = await api('cloudWorkspaceConnect', { ...input, workspaceID }, controller.signal)
      if (!current(controller)) return
      if (value.state !== 'available') { setError(errorText(value.state)); return }
      setBinding({ ...value, projectKey: input.projectKey }); changed?.()
    } catch { if (current(controller)) setError(errorText('unavailable')) }
    finally { if (current(controller)) setBusy(false) }
  }
  async function disconnect() {
    if (busy || disabled || !binding?.workspaceID) return
    setMenu(false); setBusy(true); setError('')
    const controller = new AbortController(); request.current?.abort(); request.current = controller
    try { const value = await api('cloudWorkspaceDisconnect', { ...input, workspaceID: binding.workspaceID }, controller.signal); if (current(controller)) { if (value.state !== 'available') setError(errorText(value.state)); else { setBinding({ ...value, projectKey: input.projectKey }); setConfirmUnlink(false); changed?.() } } }
    catch { if (current(controller)) setError(errorText('unavailable')) }
    finally { if (current(controller)) setBusy(false) }
  }
  const bound = binding?.bindingState === 'available', stale = binding?.workspaceID && !bound
  const workspace = workspaces.find((item: any) => item.workspaceId === binding?.workspaceID)
  return <div className="ecnu-project-workspace-control" role="group" aria-label="项目工作区">
    {(bound || !stale) && <Button ref={anchor} variant="ghost" size="sm" disabled={busy || disabled || !binding} aria-haspopup="menu" aria-expanded={bound ? menu : picker}
      title={bound ? `${workspace?.path ?? ''} · 此项目的会话共用该工作区，已启用云端资料检索。点击管理关联。` : '为此项目选择或新建一个本地工作区；项目内的会话共用它。'}
      onClick={() => bound ? setMenu(true) : setPicker(true)}>
      {busy ? '正在处理…' : bound ? workspace ? workspaceDisplayTitle(workspace.title, '默认工作区') : '本地工作区' : !binding && !error ? '正在读取工作区…' : '选择项目工作区'}
      {bound && <IconLinkOutlineRegular size={13} aria-hidden="true" />}<IconChevronDownOutlineRegular size={13} />
    </Button>}
    <Menu open={menu && bound} anchor={null} anchorRef={anchor} side="top" portal items={[{ id: 'unlink', label: '解除项目关联…', disabled: busy || disabled }]}
      onClose={() => setMenu(false)} onSelect={() => { if (!busy && !disabled) { setMenu(false); setConfirmUnlink(true) } }} />
    <Modal open={confirmUnlink} title="解除项目关联？" closeLabel="关闭" onClose={() => { if (!busy) setConfirmUnlink(false) }}
      footer={<><Button variant="ghost" disabled={busy} data-modal-autofocus onClick={() => setConfirmUnlink(false)}>取消</Button><Button variant="primary" style={{ color: 'var(--dsw-static-neutral-bluish-00,#fff)' }} disabled={busy || disabled} onClick={() => void disconnect()}>{busy ? '正在解除…' : '解除关联'}</Button></>}>
      <p>解除「{project.title || '当前项目'}」与「{workspace ? workspaceDisplayTitle(workspace.title, '默认工作区') : '本地工作区'}」的关联后，该工作区将停止使用此项目的云端资料检索。</p>
      <p>本地会话、文件和当前草稿都会保留，不会删除或移动。之后可重新选择项目工作区。</p>
      {error && <p role="alert">{error}</p>}
    </Modal>
    {renderFactorySlot('workspace.picker', { open: picker, anchorRef: anchor, selectedId: binding?.workspaceID, onPick: (id: string) => { if (!busy && !disabled) void connect(id) }, onClose: () => setPicker(false) })}
    {stale && <span role="alert">{errorText(binding.bindingState)}<Button variant="ghost" size="sm" disabled={busy || disabled} onClick={() => setConfirmUnlink(true)}>解除失效关联</Button></span>}
    {error && <>{!onError && <span role="alert">{error}</span>}<Button variant="ghost" size="sm" disabled={busy || disabled} onClick={() => void refresh(true)}>重试</Button></>}
  </div>
}

/** Local grants stay manageable even after the cloud project is no longer visible. */
export function WorkspaceBindings({ lease, api, useWorkspaces, changed }: any) {
  const workspaces = useWorkspaces((state: any) => state.items)
  const [bindings, setBindings] = useState<any[]>([]), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  async function refresh() {
    const controller = new AbortController(); request.current?.abort(); request.current = controller
    setBusy(true); setError('')
    try {
      const value = await api('cloudWorkspaceBindings', { lease }, controller.signal)
      if (controller.signal.aborted) return
      if (value.state !== 'available') setError('暂时无法读取本地关联，可稍后重试。')
      else setBindings(value.bindings)
    } catch { if (!controller.signal.aborted) setError('暂时无法读取本地关联，可稍后重试。') }
    finally { if (!controller.signal.aborted) setBusy(false) }
  }
  useEffect(() => { void refresh(); return () => { request.current?.abort() } }, [lease])
  async function disconnect(row: any) {
    const controller = new AbortController(); request.current?.abort(); request.current = controller
    setBusy(true); setError('')
    try {
      const value = await api('cloudWorkspaceDisconnect', { lease, projectKey: row.projectKey, workspaceID: row.workspaceID }, controller.signal)
      if (controller.signal.aborted) return
      if (value.state !== 'available') setError(errorText(value.state))
      else { setBindings(old => old.filter(item => item !== row)); changed?.() }
    } catch { if (!controller.signal.aborted) setError(errorText('unavailable')) }
    finally { if (!controller.signal.aborted) setBusy(false) }
  }
  if (!bindings.length && !error) return null
  return <details className="ecnu-local-bindings"><summary>已关联工作区{bindings.length ? ` · ${bindings.length}` : ''}</summary>
    <p className="ecnu-caption">解除关联仅停止此工作区的项目检索，保留本地任务和文件。</p>
    {bindings.map(row => { const workspace = workspaces.find((item: any) => item.workspaceId === row.workspaceID); return <div className="ecnu-project-workspace-foot" key={row.workspaceID}>
      <span>{row.title} · {workspace ? workspaceDisplayTitle(workspace.title, '默认工作区') : '已移除的工作区'}</span>
      <Button variant="ghost" size="sm" disabled={busy} aria-label={`解除 ${row.title} 的工作区关联`} onClick={() => void disconnect(row)}>解除关联</Button>
    </div> })}
    {error && <p role="alert" className="ecnu-notice">{error}<Button variant="ghost" size="sm" disabled={busy} onClick={() => void refresh()}>重试</Button></p>}
  </details>
}
