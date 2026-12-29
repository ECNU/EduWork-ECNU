import React, { useRef, useState, useSyncExternalStore } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'

const hints: Record<string, string> = {
  credential_changed: '登录状态已更新，请重试。',
  not_connected: '请先登录学校账号。',
  authorization_required: '缺少诊断权限，请重新登录学校账号。仍不可用时可导出诊断。',
  access_denied: '学校未允许本次上报，请先导出诊断。',
  permission_denied: '仅限本机用户上报。',
  invalid_request: '学校未接受本次上报，请检查说明或稍后再试。',
  rate_limited: '上报次数已达上限，请稍后再试。',
  not_found: '上报服务或原问题单不可用。',
  conflict: '问题单状态已变化，请保留本地导出。',
  expired: '草稿已过期，请重新填写。',
  unsupported: '学校暂不支持此格式，请导出诊断。',
  export_failed: '未能生成上报包，请尝试导出诊断。',
  too_large: '诊断包超过 20 MiB，请改用本地导出。',
  busy: '正在处理上一份报告，请稍后再试。',
  draft_limit: '待提交的报告已达上限，请先处理原有报告。',
  stale: '登录或报告已变化，请重新打开。',
  pending: '上次未确认提交。重试将沿用原说明和诊断包。',
  unavailable: '暂时无法确认结果，请稍后重试。',
  unexpected_response: '未能确认处理状态，请稍后重试。',
  disabled: '此版本暂不支持上报。',
  checking: '已提交，学校正在检查附件。',
  submitted: '问题单已提交。',
  rejected: '问题单已提交，附件未通过检查。',
}
type Action = 'inspect' | 'send' | 'retry' | 'discard'
type Result = { state: string; lease?: string; handle?: string; description?: string; pending?: boolean; reportID?: string }
type Submit = (input: object) => Promise<Result>

export function DiagnosticAction({ store, submit }: { store: any; submit: Submit }) {
  const account: any = useSyncExternalStore(store.subscribe, store.getSnapshot)
  if (!account.diagnosticReports) return null
  return <ReportButton key={account.lease ?? 'signed-out'} submit={submit}/>
}

function ReportButton({ submit }: { submit: Submit }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result>({ state: 'loading' }), [description, setDescription] = useState('')
  const [consent, setConsent] = useState(false), [discard, setDiscard] = useState(false)
  const ticket = useRef<{ lease?: string; handle?: string }>({}), active = useRef(false)
  const pending = result.state === 'pending' || !!result.pending
  const finished = !!result.reportID
  const retryable = ['pending', 'unavailable', 'unexpected_response', 'rate_limited', 'credential_changed'].includes(result.state)
  const form = !!ticket.current.handle && !finished
  async function run(action: Action) {
    if (active.current) return
    active.current = true
    setBusy(true)
    if (action === 'inspect') {
      setResult({ state: 'loading' }); setOpen(true); setDescription(''); ticket.current = {}
    }
    const input = action === 'inspect' ? { action } : action === 'discard' ? { action, ...ticket.current }
      : { action, ...ticket.current, consent, ...(action === 'send' && { description: description.trim() }) }
    try {
      const value = await submit(input)
      if (action === 'inspect' && value.handle && value.lease) {
        ticket.current = { lease: value.lease, handle: value.handle }
        setDescription(value.description ?? '')
      }
      if (value.state === 'discarded') { setDescription(''); setOpen(false) }
      if (!value.pending && value.state !== 'pending' && value.state !== 'ready') ticket.current = {}
      setResult(value)
    } catch {
      ticket.current = {}
      setResult({ state: 'unavailable' })
    } finally {
      active.current = false
      setBusy(false); setConsent(false); setDiscard(false)
    }
  }
  function close() {
    if (active.current) return
    ticket.current = {}
    setDescription(''); setConsent(false); setDiscard(false); setOpen(false)
    setResult({ state: 'loading' })
  }
  const note = { fontSize: 13, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)' }
  return <>
    <Button variant="outline" onClick={() => void run('inspect')}>上报学校</Button>
    <style>{'.ecnu-report-dialog{width:min(440px,100%);max-height:calc(100dvh - 52px)}.ecnu-report-dialog .ecnu-report-body{min-height:0;overflow:auto;overscroll-behavior:contain}.ecnu-report-dialog>div:last-child{flex-shrink:0;flex-wrap:wrap}.ecnu-report-body>div:last-child{margin-top:0}.ecnu-report-dialog textarea:focus-visible{outline:2px solid var(--dsw-alias-border-focus,currentColor);outline-offset:2px}.ecnu-report-dialog .ecnu-report-body{scrollbar-width:thin}@media(max-height:520px){.ecnu-report-dialog .ecnu-report-body textarea{height:60px}.ecnu-report-dialog .ecnu-report-body>div:last-child>div{gap:6px!important}.ecnu-report-dialog .ecnu-report-body>div:first-child{padding-top:12px}.ecnu-report-dialog{gap:10px;padding-bottom:12px}}'}</style>
    <Modal className="ecnu-report-dialog" contentClassName="ecnu-report-body" open={open} title={finished ? '上报结果' : discard ? '放弃这份报告？' : '向学校上报故障'} closeLabel="关闭" onClose={close}
      footer={discard ? <>
        <Button disabled={busy} onClick={() => setDiscard(false)}>返回</Button>
        <Button disabled={busy} variant="primary" onClick={() => void run('discard')}>放弃本地草稿</Button>
      </> : <>
        {form && pending && <Button disabled={busy} onClick={() => setDiscard(true)}>放弃草稿</Button>}
        <Button disabled={busy} onClick={close}>{finished ? '完成' : form && !pending ? '取消' : '关闭'}</Button>
        {form && (!pending || retryable) && <Button disabled={busy || !consent || !description.trim()} variant="primary"
          onClick={() => void run(pending ? 'retry' : 'send')}>{busy ? '正在上报…' : pending ? '重试上报' : '确认上报'}</Button>}
      </>}>
      {discard ? <p style={note}>本机将不再保留这份草稿，已提交到学校的内容仍会保留。</p> :
        <div style={{ display: 'grid', gap: 12, marginTop: 6, minWidth: 0 }}>
          {result.state !== 'ready' && <div role="status" style={note}>{result.state === 'loading' ? '正在检查登录状态…' : hints[result.state] ?? hints.unavailable}</div>}
          {form && <>
            <label style={{ display: 'grid', gap: 8, fontSize: 14 }}>问题描述
              <textarea data-modal-autofocus rows={4} maxLength={4000} placeholder="做了什么，遇到了什么问题？请勿填写密码或个人隐私。"
                style={{ padding: 12, borderRadius: 10, lineHeight: 1.6, resize: 'vertical', minWidth: 0, width: '100%',
                  boxSizing: 'border-box', background: 'transparent', border: '1px solid var(--dsw-alias-border-l2, #8886)', color: 'inherit', fontFamily: 'inherit', fontSize: 14 }}
                value={description} disabled={busy} readOnly={pending} onChange={e => setDescription(e.target.value)} />
            </label>
            <div style={note}>包含版本、运行状态和错误码。如有异常退出记录，还会附上故障时间、退出原因线索和内存使用摘要。不会附上对话、文档或完整日志。</div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13 }}>
              <input type="checkbox" disabled={busy} checked={consent} onChange={e => setConsent(e.target.checked)} style={{ margin: 0, flexShrink: 0 }}/>
              同意将问题描述和诊断摘要发送给学校
            </label>
          </>}
          {pending && <div style={note}>草稿保留至退出应用，最长 24 小时。</div>}
          {finished && <div style={{ fontSize: 14, overflowWrap: 'anywhere', userSelect: 'text' }}>问题单号　{result.reportID}</div>}
        </div>}
    </Modal>
  </>
}
