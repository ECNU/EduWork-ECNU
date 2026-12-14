import { createHash, randomUUID } from 'node:crypto'
import { schoolArchive } from './diagnostic-archive.js'
import { readJSON } from './core.js'

const root = '/api/worker/v1/diagnostics/reports'
const scopes = ['diagnostics.read', 'diagnostics.write']
const maxBytes = 20 * 1024 * 1024
const day = 24 * 60 * 60 * 1000
const submitted = new Set(['CHECKING', 'RECEIVED', 'INVESTIGATING', 'RESOLVED', 'DUPLICATE'])
const fail = state => { throw Object.assign(new Error('Diagnostic operation failed'), { diagnosticState: state }) }
function id(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
  if (typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)) return value
  fail('unexpected_response')
}

// The only file source is the desktop's own bounded, redacted export. Never
// accept a path, archive, report ID or destination from the renderer.
async function createDraft(result, description, handle, now) {
  if (result?.shell !== 'electron' || result.phase !== 'exported' || typeof result.archive !== 'string' ||
      !result.archive || typeof result.version !== 'string' || !result.version || result.version.length > 100) fail('export_failed')
  if (result.archive.length > Math.ceil(maxBytes / 3) * 4) fail('too_large')
  let bytes = Buffer.from(result.archive, 'base64')
  if (bytes.length > maxBytes) fail('too_large')
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50 || bytes.toString('base64') !== result.archive) fail('export_failed')
  bytes = await schoolArchive(bytes, result.version).catch(() => fail('export_failed'))
  if (bytes.length > maxBytes) fail('too_large')
  const attachment = { name: 'diagnostic.zip', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
  const body = JSON.stringify({ idempotency_key: randomUUID(), consent: true, description,
    metadata: { client_version: result.version, platform: process.platform }, attachments: [attachment] })
  return { handle, body, description, bytes, expires: now + day }
}

const httpError = status => ({ 400: 'invalid_request', 401: 'not_connected',
  404: 'not_found', 409: 'conflict', 413: 'too_large', 415: 'unsupported', 429: 'rate_limited' })[status]
  ?? (status >= 500 || status === 408 ? 'unavailable' : 'unexpected_response')

// One unsubmitted package per account. No archive or OAuth credential in the
// UI store, settings, telemetry or logs. No background delivery.
export class DiagnosticReports {
  constructor(platform, collect, now = Date.now) {
    this.platform = platform
    this.collect = collect
    this.now = now
    this.drafts = new Map()
    this.generation = new AbortController()
  }
  invalidateActive() {
    if (!this.busy) return
    this.generation.abort('credential-change')
    this.generation = new AbortController()
  }
  reset() { this.generation.abort(); this.generation = new AbortController(); this.ticket = null }
  dispose() { this.reset(); this.drafts.clear(); clearTimeout(this.timer) }
  prune() {
    clearTimeout(this.timer)
    let next = Infinity
    for (const [key, draft] of this.drafts) {
      if (draft.expires <= this.now()) this.drafts.delete(key)
      else next = Math.min(next, draft.expires)
    }
    if (Number.isFinite(next)) {
      this.timer = setTimeout(() => this.prune(), Math.max(1, next - this.now()))
      this.timer.unref()
    }
  }
  async run(input) {
    const { platform, generation } = this
    if (!platform.config?.diagnosticReports || !platform.config.origin.startsWith('https://') || !this.collect) return { state: 'disabled' }
    if (this.busy) return { state: 'busy' }
    this.busy = true
    let draft, account, guard
    try {
      this.prune()
      const check = async () => {
        const current = await platform.account()
        if (generation.signal.reason === 'credential-change') fail('credential_changed')
        if (!current?.accountID || generation.signal.aborted || !platform.current(current) ||
            (account && (current.scope !== account.scope || current.lease !== account.lease))) fail('not_connected')
        if (!scopes.every(scope => current.scopes?.includes(scope))) fail('authorization_required')
        return current
      }
      account = await check()
      draft = this.drafts.get(account.scope)
      if (input.action === 'inspect') {
        this.ticket = { lease: account.lease, handle: draft?.handle ?? randomUUID() }
        return { state: draft ? 'pending' : 'ready', ...this.ticket, ...(draft && { description: draft.description }) }
      }
      if (input.lease !== account.lease || input.lease !== this.ticket?.lease || input.handle !== this.ticket.handle) fail('stale')
      if (input.action === 'discard' && draft?.handle === input.handle) {
        this.drafts.delete(account.scope); this.ticket = null
        return { state: 'discarded' }
      }
      if (input.consent !== true) fail('consent_required')
      if (input.action === 'send' && !draft) {
        if (typeof input.description !== 'string' || !input.description.trim() || input.description.length > 4000) fail('invalid_request')
        if (this.drafts.size >= 10) fail('draft_limit')
        const result = await this.collect().catch(() => fail('export_failed'))
        await check()
        draft = await createDraft(result, input.description.trim(), input.handle, this.now())
        await check()
        this.drafts.set(account.scope, draft)
        this.prune()
      } else if (input.action !== 'retry' || !draft || draft.handle !== input.handle) fail('stale')

      // Pin the active Gateway session BEFORE the last identity check. The
      // provider revokes this scope synchronously on logout or replacement,
      // including the window while authorizedFetch awaits discovery.
      const gateway = await platform.accounts.callBackend?.('createGatewayScope', platform.config.profileID)
      if (!gateway?.open) fail('disabled')
      guard = gateway.open(generation.signal)
      const request = async (path, body) => {
        await check()
        guard.assertCurrent()
        if (this.drafts.get(account.scope) !== draft || draft.expires <= this.now()) fail('expired')
        const { profileID, origin } = platform.config
        const url = origin + path
        const signal = AbortSignal.any([guard.signal, AbortSignal.timeout(60000)])
        const response = await platform.accounts.authorizedFetch(profileID, url, {
          method: body === undefined ? 'GET' : 'POST', cache: 'no-store', redirect: 'error', signal,
          headers: { accept: 'application/json', ...(body !== undefined && { 'content-type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json' }) },
          ...(body !== undefined && { body }),
        }, body === undefined ? { serviceURL: url } : { issuerServicePath: path })
        try {
          if (response.status === 403) {
            const body = await readJSON(response).catch(() => null)
            fail(body?.code === 'insufficient_scope' || body?.reauth_required === true ? 'authorization_required' : 'access_denied')
          }
          if (!response.ok) fail(httpError(response.status))
          const value = await readJSON(response)
          await check()
          guard.assertCurrent()
          return value
        } finally { await response.body?.cancel().catch(() => {}) }
      }
      // A response may be lost at any stage. With a known ID consult detail
      // before any replay, otherwise repeat the exact idempotent create.
      let report = draft.reportID ? await request(root + '/' + draft.reportID) : await request(root, draft.body)
      const reportID = id(report?.id)
      if (draft.reportID && draft.reportID !== reportID) fail('unexpected_response')
      draft.reportID = reportID
      const path = root + '/' + reportID
      if (report.state === 'DRAFT') {
        if (report.attachments?.length !== 1) fail('unexpected_response')
        const attachmentID = id(report.attachments[0].id)
        if (draft.attachmentID && draft.attachmentID !== attachmentID) fail('unexpected_response')
        draft.attachmentID = attachmentID
        if (!draft.uploaded) {
          const ack = await request(path + '/attachments/' + attachmentID, draft.bytes)
          if (id(ack?.id) !== attachmentID || ack.uploaded !== true || ack.size !== draft.bytes.length) fail('unexpected_response')
          draft.uploaded = true
        }
        report = await request(path + '/complete', '{}')
        if (!report?.state) report = await request(path)
        if (report.id !== undefined && id(report.id) !== reportID) fail('unexpected_response')
      }
      if (report.state === 'EXPIRED') fail('expired')
      if (!submitted.has(report.state)) fail('unexpected_response')
      this.drafts.delete(account.scope)
      this.ticket = null
      return { state: report.attachments?.some(item => item.state === 'REJECTED') ? 'rejected'
        : report.state === 'CHECKING' ? 'checking' : 'submitted', reportID }
    } catch (error) {
      if (generation.signal.reason === 'credential-change') {
        // The very first authorization read can itself trigger a refresh.
        // Recheck identity for the status only. Never replay a user action.
        const current = await platform.account().catch(() => null)
        if (current?.accountID && (!account || current.scope === account.scope) && platform.current(current)) {
          return { state: scopes.every(s => current.scopes?.includes(s)) ? 'credential_changed' : 'authorization_required',
            ...(draft && this.drafts.get(current.scope) === draft && { pending: true }) }
        }
      }
      if (generation.signal.aborted || guard?.signal.aborted || account && !platform.current(account)) return { state: 'not_connected' }
      const state = error?.diagnosticState || (error?.code === 'oidc_login_required' ? 'not_connected' : 'unavailable')
      return { state, ...(draft && this.drafts.get(account.scope) === draft && { pending: true }) }
    } finally { guard?.close(); this.busy = false }
  }
}
