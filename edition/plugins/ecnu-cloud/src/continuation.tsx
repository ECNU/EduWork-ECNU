import React, { useEffect, useRef, useState } from 'react'
import { Button, IconChevronDownOutlineRegular, IconFolderOpenOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { ProjectWorkspace } from './project-workspace.js'
import { workspaceDisplayTitle } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
const messages: Record<string, string> = {
  history_changed: '云端历史已更新，请重新打开这段会话。草稿仍保留在此。', unsupported_history: '这段历史暂不能完整导入，可继续阅读。',
  missing_workspace: '原工作区已移除，请先恢复工作区。', missing_directory: '原工作区目录不可用，请先恢复目录。',
  project_missing_workspace: '项目工作区已移除，请先恢复工作区。', project_missing_directory: '项目工作区目录不可用，请先恢复目录。',
  missing_or_moved_session: '本地续聊已移出原工作区，请先恢复其位置。', binding_needs_repair: '本地续聊的关联需要修复，未创建重复会话。',
  project_workspace_mismatch: '这条会话之前接续到了其他工作区，需要先修复项目归属。不会重复导入。',
  project_mapping_unavailable: '项目关联暂未读取完整，请刷新云端项目后重试。', project_unbound: '请先设置此项目唯一的本地工作区。',
  workspace_already_linked: '这个工作区已关联其他项目，请选择另一个或新建工作区。', project_already_linked: '项目已关联其他工作区，请刷新后重试。',
  workspace_changed: '请先恢复上次导入使用的工作区。', account_changed: '学校登录状态已变化，请重新打开会话。',
  session_already_bound: '这条本地会话已有其他来源，未更改其归属。草稿仍保留。',
  binding_changed: '项目的工作区关联已变化，未发送。草稿仍保留，请恢复原关联后重试。',
}
const errorText = (state: string) => messages[state] ?? '暂未完成，请重试。草稿和已保存的历史都会保留。'
// Owned by the authenticated navigation instance. Nothing is persisted to disk.
type ProjectCreation = { workspaceID: string, session: Promise<string> }
export type CloudDraft = { text: string, workspaceID?: string, creation?: ProjectCreation }

export function Continuation({ drafts, onWorkspaceState, preview, project, api, sendSession, createSession, changed, renderFactorySlot, useWorkspaces }: any) {
  const workspaces = useWorkspaces((state: any) => state.items)
  const draftKey = JSON.stringify([preview.lease, preview.summary.conversationID ? 'conversation' : 'project', preview.summary.conversationID || project?.projectKey])
  const saved: CloudDraft | undefined = drafts?.get(draftKey)
  const [destination, setDestination] = useState<any>(null), [busy, setBusy] = useState(false), [draft, setDraft] = useState(saved?.text ?? '')
  const [bindingRevision, setBindingRevision] = useState(0)
  const [workspaceID, setWorkspaceID] = useState<string | undefined>()
  const [picker, setPicker] = useState(false), [failure, setFailure] = useState('')
  const anchor = useRef<HTMLButtonElement>(null), active = useRef(true), request = useRef<AbortController | null>(null), lock = useRef(false), created = useRef<ProjectCreation | undefined>(saved?.creation)
  const isNew = !preview.summary.conversationID, isProject = !!project || !!preview.summary.projectID
  const projectKey = project?.projectKey ?? destination?.projectKey
  const input = { lease: preview.lease, conversationID: preview.summary.conversationID }
  function remember(text: string, workspace = workspaceID) {
    // Editing a restored draft must not adopt a different project binding.
    const target = isProject ? drafts?.get(draftKey)?.workspaceID ?? workspace : workspace
    if (text || created.current) drafts?.set(draftKey, { text, workspaceID: target, creation: created.current })
    else drafts?.delete(draftKey)
  }

  useEffect(() => {
    active.current = true
    let cancelled = false
    setDestination(null); onWorkspaceState?.(null)
    const promise = isNew ? api('cloudWorkspaceState', { lease: preview.lease, projectKey }) : api('cloudDestination', input)
    void promise.then((value: any) => {
      if (!active.current || cancelled) return
      setDestination(value)
      onWorkspaceState?.(value)
      // The user can type before the first association finishes loading.
      const pending = drafts?.get(draftKey)
      if (isProject && pending?.text && !pending.workspaceID && value.state === 'available' && value.workspaceID) {
        pending.workspaceID = value.workspaceID
      }
      const preferred = saved?.workspaceID
      const fallback = preferred ? workspaces.find((w: any) => w.workspaceId === preferred)?.workspaceId
        : workspaces.find((w: any) => w.title === 'default-workspace')?.workspaceId ?? (workspaces.length === 1 ? workspaces[0].workspaceId : undefined)
      setWorkspaceID(value.workspaceID ?? (!isProject ? fallback : undefined))
      setFailure(value.state !== 'available' ? errorText(value.state) : '')
    }).catch(() => { if (active.current && !cancelled) setFailure(errorText('unavailable')) })
    return () => { cancelled = true; active.current = false; request.current?.abort() }
  }, [bindingRevision])
  const existing = !isNew && destination?.bindingState === 'available'
  const unboundProject = isProject && ['unbound', 'project_unbound'].includes(destination?.bindingState) && !destination?.workspaceID
  const invalid = destination?.bindingState && !['available', 'unbound', 'project_unbound'].includes(destination.bindingState)
  const selected = workspaces.find((item: any) => item.workspaceId === workspaceID)
  const workspaceChanged = isProject && !!draft && !!saved?.workspaceID && !!workspaceID && saved.workspaceID !== workspaceID
  function acceptWorkspace() {
    if (!workspaceChanged || busy || invalid || existing || destination?.state !== 'available' || !selected) return
    // The previous local session stays in its original workspace. Adoption never sends.
    created.current = undefined
    drafts.set(draftKey, { text: draft, workspaceID })
    setFailure('')
    setBindingRevision(value => value + 1)
  }
  async function submit() {
    if (workspaceChanged || lock.current || !draft.trim() || !destination || destination.state !== 'available' || invalid || !isNew && !preview.importable) return
    if (unboundProject) { setFailure('请先选择项目工作区。草稿会保留。'); return }
    if (!selected && !existing) { if (!isProject) setPicker(true); return }
    lock.current = true; setBusy(true); setFailure('')
    const controller = new AbortController(); request.current = controller
    const current = () => active.current && !controller.signal.aborted
    try {
      const target = workspaceID
      if (isProject) {
        const status = await api('cloudWorkspaceState', { lease: preview.lease, projectKey }, controller.signal)
        if (!current()) return
        onWorkspaceState?.(status)
        if (status.state !== 'available') { setFailure(errorText(status.state)); return }
        if (status.bindingState === 'unbound') { setFailure('项目尚未关联工作区，请先选择。草稿会保留。'); return }
        if (status.bindingState !== 'available') { setFailure(errorText('project_' + status.bindingState)); return }
        if (!target || status.workspaceID !== target) {
          onWorkspaceState?.(null); setFailure(errorText('binding_changed')); changed?.(); return
        }
      }
      let result
      if (isNew) {
        if (created.current && created.current.workspaceID !== target) { setFailure(errorText('binding_changed')); return }
        if (!created.current) {
          created.current = { session: createSession(target, current), workspaceID: target! }
          remember(draft)
        }
        // A failed registration/send can be retried after visiting another page.
        const creation = created.current
        const sessionID = await creation.session.catch((error: unknown) => {
          const pendingDraft = drafts?.get(draftKey)
          if (pendingDraft?.creation === creation) delete pendingDraft.creation
          created.current = undefined
          throw error
        })
        if (!current()) return
        result = await api('cloudRegisterProjectSession', { lease: preview.lease, projectKey, workspaceID: target, sessionID }, controller.signal)
      } else result = await api('cloudImport', { ...input, workspaceID: target, snapshot: preview.snapshot }, controller.signal)
      if (!current()) return
      if (result.state !== 'available') { setFailure(errorText(result.state)); return }
      if (isProject) {
        const grant = await api('cloudWorkspaceState', { lease: preview.lease, projectKey, workspaceID: target, sessionID: result.sessionID }, controller.signal)
        if (!current()) return
        onWorkspaceState?.(grant)
        if (grant.state !== 'available') { setFailure(errorText(grant.state)); return }
        if (grant.bindingState !== 'available' || grant.workspaceID !== target) { setFailure(errorText('project_workspace_mismatch')); return }
      }
      const sentDraft = drafts?.get(draftKey)
      await sendSession(result.sessionID, draft, current, preview.lease, isProject ? { projectKey, workspaceID: target } : undefined)
      if (sentDraft && drafts?.get(draftKey) === sentDraft) drafts.delete(draftKey)
      if (current()) { created.current = undefined; setDraft(''); changed?.() }
    } catch (error: any) { if (current()) setFailure(errorText(error?.code ?? 'unavailable')) }
    finally { lock.current = false; if (active.current) setBusy(false) }
  }
  return <footer className="ecnu-continuation"><div className="ecnu-continuation-inner">
    <div className="ecnu-draft"><textarea aria-label={isNew ? '在项目中新建会话' : '在 EduWork 继续这段对话'} placeholder={isNew ? '基于这个项目，开始手边的工作…' : '继续这段对话…'} rows={2} value={draft} disabled={busy} maxLength={20000} onChange={e => {
      const text = e.target.value
      remember(text)
      setDraft(text)
    }} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit() } }} />
      <div className="ecnu-draft-actions"><div className="ecnu-workspace-pick"><IconFolderOpenOutlineRegular size={15} />
        {isProject ? <ProjectWorkspace project={project ?? { projectKey, title: '当前项目' }} lease={preview.lease} conversationID={preview.summary.conversationID} disabled={busy} onError={setFailure} changed={() => { setBindingRevision(value => value + 1); changed?.() }} {...{ api, renderFactorySlot, useWorkspaces }} /> : <Button ref={anchor} variant="ghost" size="sm" disabled={busy || !destination || existing} aria-haspopup="menu" aria-expanded={picker} onClick={() => setPicker(true)} title={selected?.path}>
          {selected ? workspaceDisplayTitle(selected.title, '默认工作区') : '选择本地工作区'}<IconChevronDownOutlineRegular size={13} /></Button>}
      </div><Button variant="primary" className="ecnu-continue-primary" disabled={busy || workspaceChanged || !destination || destination.state !== 'available' || invalid || (isProject && !workspaceID) || !draft.trim() || !isNew && !preview.importable} onClick={() => void submit()}>{busy ? '正在接续…' : '在 EduWork 发送'}</Button></div>
    </div>
    {!isProject && renderFactorySlot('workspace.picker', { open: picker, anchorRef: anchor, selectedId: workspaceID, onPick: (id: string) => { if (draft) remember(draft, id); setWorkspaceID(id); setPicker(false) }, onClose: () => setPicker(false) })}
    <p className="ecnu-continue-note">{unboundProject && '项目共用一个工作区。'}{existing ? '继续已有的本地会话。' : isNew ? '发送后在本地新建会话。' : '首次发送带入云端历史。'}后续消息不同步回 ChatECNU。</p>
    {workspaceChanged && !invalid && destination?.state === 'available' && <div role="alert" className="ecnu-notice">
      {existing || !selected ? errorText('binding_changed') : created.current ? '项目工作区有变化。改用后将在新工作区另建会话。' : '项目工作区有变化。请确认草稿去向。'}
      {!existing && selected && <Button className="ecnu-adopt-workspace" variant="ghost" size="sm" disabled={busy} onClick={acceptWorkspace}>改用「{workspaceDisplayTitle(selected.title, '默认工作区')}」</Button>}
    </div>}
    {invalid && <p role="alert" className="ecnu-notice">{errorText(destination.bindingState)}</p>}
    {failure && <p role="alert" className="ecnu-notice">{failure}</p>}
  </div></footer>
}
