import { createHash, randomUUID } from 'node:crypto'

import { studioCatalog, publicStudios } from './studio-catalog.js'
export function configuration(raw = {}) {
  if (!raw.origin || !raw.profileID) return null
  const url = new URL(raw.origin)
  if (url.origin !== raw.origin || !(url.protocol === 'https:' || raw.allowInsecureDevelopment === true && url.protocol === 'http:')) throw Error('Invalid platform origin')
  return { origin: url.origin, profileID: raw.profileID, allowInsecureDevelopment: raw.allowInsecureDevelopment === true,
    diagnosticReports: raw.diagnosticReports === true, announcements: raw.announcements !== false, applications: raw.applications !== false && !(Array.isArray(raw.applications) && raw.applications.length === 0), downloadOrigins: raw.downloadOrigins ?? [] }
}
export async function readJSON(response) {
  const reader = response.body?.getReader()
  if (!reader) throw Error('Empty response')
  let size = 0; const chunks = []
  try {
    for (;;) { const { value, done } = await reader.read(); if (done) break; size += value.byteLength; if (size > 1048576) throw Error('Response too large'); chunks.push(Buffer.from(value)) }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } finally { await reader.cancel().catch(() => {}) }
}
export function failure(status, body = {}) {
  if (status === 401) return 'not_connected'
  if (status === 403) return body.code === 'insufficient_scope' ? 'authorization_required' : body.code === 'challenge_mismatch' ? 'handshake_expired' : 'access_denied'
  if (status === 400) return 'invalid_request'
  return 'unavailable'
}
export const hints = {
  not_connected: '请通过学校登录连接后打开工作台。', authorization_required: '学校登录尚未授权此工作台，请更新学校登录授权后重试。',
  access_denied: '当前账号或客户端不能使用此服务，请联系平台管理员。', handshake_expired: '连接握手已失效，请重新打开工作台。',
  invalid_request: '工作台连接参数不被服务端接受。', unavailable: '服务暂时不可用，请稍后重试。',
}
const timestamp = value => typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/u.test(value) ? Date.parse(value) : NaN
export function notifications(body) {
  const serverTime = timestamp(body?.server_time)
  if (!Number.isFinite(serverTime) || !Array.isArray(body.notifications) || body.notifications.length > 1000) throw Error('Invalid announcement response')
  const seen = new Set()
  const rows = body.notifications.map(row => {
    const expires = timestamp(row.expires_at), updated = timestamp(row.updated_at)
    if (!Number.isSafeInteger(row.id) || row.id < 1 || seen.has(row.id) || typeof row.content !== 'string' || row.content.length > 20000 || !Number.isFinite(expires) || !Number.isFinite(updated)) throw Error('Invalid announcement')
    seen.add(row.id)
    return { id: row.id, content: row.content, updatedAt: row.updated_at, remainingMs: Math.max(0, expires - serverTime) }
  }).filter(row => row.remainingMs > 0)
  return rows
}

export class PlatformController {
  constructor({ accounts, desktop, config, now = () => performance.now() }) {
    this.accounts = accounts; this.desktop = desktop; this.config = configuration(config); this.now = now
    this.generation = 0; this.scope = null; this.lease = randomUUID(); this.views = new Map(); this.loading = new Map(); this.closed = false
    this.studios = []; this.catalogFetched = -Infinity; this.catalogPending = null; this.catalogState = 'idle'; this.catalogBlocked = false
    this.rows = []; this.readAt = 0; this.fetched = -Infinity; this.noticeState = 'idle'; this.noticePending = null
  }
  async reset() {
    this.generation++; this.scope = null; this.lease = randomUUID(); this.rows = []; this.fetched = -Infinity; this.noticePending = null
    this.studios = []; this.catalogFetched = -Infinity; this.catalogPending = null; this.catalogState = 'idle'; this.catalogBlocked = false
    const previous = [...this.views.values()]; this.views.clear(); this.loading.clear()
    await Promise.allSettled(previous.map(row => this.desktop({ action: 'close', handle: row.handle })))
  }
  async account() {
    if (this.closed || !this.config) return null
    const generation = this.generation
    const authorization = await this.accounts.accountAuthorization?.(this.config.profileID)
    if (this.closed || generation !== this.generation) return null
    if (!authorization) { if (this.scope) await this.reset(); return null }
    const scope = createHash('sha256').update(JSON.stringify([this.config.origin, this.config.profileID, authorization.accountID])).digest('hex')
    if (this.scope && this.scope !== scope) { await this.reset(); return null }
    this.scope = scope
    return { ...authorization, scope, generation, lease: this.lease }
  }
  current(account) { return !this.closed && account.generation === this.generation && account.scope === this.scope && account.lease === this.lease }
  async response(path, init = {}) {
    const endpoint = this.config.origin + path
    return this.accounts.authorizedFetch(this.config.profileID, endpoint, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000) },
      init.method === 'POST' ? { issuerServicePath: path, retryUnauthorized: true } : { serviceURL: endpoint })
  }
  async state() {
    const account = await this.account()
    if (!account) return { state: this.config ? 'not_connected' : 'disabled', applications: [] }
    const native = await this.desktop({ action: 'supported' }).catch(() => ({ supported: false }))
    if (!this.current(account)) return { state: 'not_connected' }
    return { state: 'available', lease: account.lease, scope: account.scope, desktop: native.supported === true,
      applications: publicStudios(this.studios) }
  }
  async catalog({ lease, refresh = false }) {
    const account = await this.account()
    if (!account || account.lease !== lease) return { state: 'not_connected', applications: [] }
    if (!this.config.applications) return { state: 'available', applications: [] }
    const age = this.now() - this.catalogFetched
    if ((!this.catalogBlocked || refresh) && age >= (refresh || this.catalogState !== 'available' ? 10000 : 60000)) {
      if (!this.catalogPending) {
        const pending = (async () => {
          try {
            const response = await this.response('/api/worker/v1/embed/studios')
            const body = response.ok ? await readJSON(response) : await readJSON(response).catch(() => ({}))
            if (!this.current(account)) return
            if (response.ok) {
              this.studios = studioCatalog(body, this.config.origin)
              this.catalogState = 'available'; this.catalogBlocked = false
            } else {
              this.catalogState = failure(response.status, body)
              this.catalogBlocked = response.status === 403
              if (response.status === 401 || response.status === 403) this.studios = []
            }
            // Removed/changed entries cannot retain an old authorized page.
            for (const row of [...this.views.values()]) {
              if (!this.current(account)) return
              if (this.views.get(row.target) !== row) continue
              if (!this.studios.some(studio => studio.target === row.target && studio.entryURL === row.entryURL)) {
                this.views.delete(row.target)
                await this.desktop({ action: 'close', handle: row.handle })
              }
            }
          } catch { if (this.current(account)) this.catalogState = 'unavailable' }
          finally { if (this.current(account)) { this.catalogFetched = this.now(); this.catalogPending = null } }
        })()
        this.catalogPending = pending
      }
      await this.catalogPending
    }
    if (!this.current(account)) return { state: 'not_connected', applications: [] }
    return { state: this.catalogState, applications: publicStudios(this.studios) }
  }
  async announcements({ lease, refresh = false }) {
    const account = await this.account()
    if (!account || account.lease !== lease || !this.config.announcements) return { state: 'not_connected', rows: [] }
    // Polling/focus from multiple mounted consumers shares one actual request.
    if (this.now() - this.fetched >= (refresh ? 10000 : 300000)) {
      if (!this.noticePending) {
        const pending = (async () => {
          try {
            const response = await this.response('/api/worker/v1/notifications')
            const body = await readJSON(response)
            if (!this.current(account)) return
            if (!response.ok) { this.noticeState = failure(response.status, body); return }
            this.rows = notifications(body); this.readAt = this.now(); this.noticeState = 'available'
          } catch { if (this.current(account)) this.noticeState = 'unavailable' }
          finally { if (this.current(account)) { this.fetched = this.now(); this.noticePending = null } }
        })()
        this.noticePending = pending
      }
      await this.noticePending
    }
    if (!this.current(account)) return { state: 'not_connected', rows: [] }
    const elapsed = Math.max(0, this.now() - this.readAt)
    return { state: this.noticeState, scope: account.scope, rows: this.rows.map(row => ({ ...row, remainingMs: Math.max(0, row.remainingMs - elapsed) })).filter(row => row.remainingMs > 0) }
  }
  async open({ lease, target }) {
    const account = await this.account()
    if (!account || account.lease !== lease) return { state: 'not_connected' }
    const catalog = await this.catalog({ lease })
    if (!this.current(account)) return { state: 'not_connected' }
    const studio = this.studios.find(row => row.target === target)
    if (!studio) return { state: catalog.state === 'available' ? 'disabled' : catalog.state }
    const listed = () => this.current(account) && this.studios.some(row => row.target === target && row.entryURL === studio.entryURL)
    const existing = this.views.get(target)
    if (existing && ['connecting', 'ready'].includes(existing.state)) return { state: 'available', handle: existing.handle }
    if (existing) { this.views.delete(target); await this.desktop({ action: 'close', handle: existing.handle }) }
    if (this.loading.has(target)) return this.loading.get(target)
    const pending = (async () => {
      // ChatECNU's ready.userid is the school account name. The OIDC sub is
      // pairwise and must not be used as its substitute. UserInfo has already
      // been verified against that sub by the shared Host identity service.
      const identity = await this.accounts.accountUserInfo?.(this.config.profileID)
      if (!this.current(account) || identity?.accountID !== account.accountID || identity.subject !== account.subject) return { state: 'not_connected' }
      if (!listed()) return { state: 'disabled' }
      if (!identity.preferredUsername) return { state: 'identity_unavailable' }
      const result = await this.desktop({ action: 'open', application: { entryURL: studio.entryURL, consumePath: '/api/worker/v1/embed/consume',
        bridgeName: 'EduWork', controllerName: 'ChatECNUEmbed', protocol: 'chatecnu.embed.v1', target,
        accountID: account.accountID, subject: identity.preferredUsername, allowInsecureDevelopment: this.config.allowInsecureDevelopment, downloadOrigins: this.config.downloadOrigins } })
      if (!listed()) { if (result.handle) await this.desktop({ action: 'close', handle: result.handle }); return { state: 'not_connected' } }
      if (!result.supported || !result.handle) return { state: 'desktop_required' }
      this.views.set(target, { handle: result.handle, account, target, entryURL: studio.entryURL, state: 'connecting' })
      this.startPump()
      return { state: 'available', handle: result.handle }
    })().catch(() => ({ state: 'unavailable' })).finally(() => { if (this.current(account)) this.loading.delete(target) })
    this.loading.set(target, pending)
    return pending
  }
  async layout({ lease, handle, bounds, visible, revision }) {
    const row = [...this.views.values()].find(row => row.handle === handle)
    if (lease !== this.lease || !row || !this.current(row.account)) return { state: 'closed' }
    if (!['connecting', 'ready'].includes(row.state)) {
      await this.desktop({ action: 'layout', handle, bounds, visible: false, revision })
      return { state: row.state }
    }
    return this.desktop({ action: 'layout', handle, bounds, visible, revision })
  }
  async close({ lease, handle }) {
    const row = [...this.views.values()].find(row => row.handle === handle)
    if (lease !== this.lease || !row) return { state: 'closed' }
    this.views.delete(row.target)
    await this.desktop({ action: 'close', handle })
    return { state: 'closed' }
  }
  async authorize(row, event) {
    row.attempt = event.eventID
    try {
      const account = await this.account()
      if (!account || !this.current(row.account) || account.accountID !== row.account.accountID) return
      const response = await this.response('/api/worker/v1/embed/tickets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: row.target, challenge: event.challenge }) })
      const body = await readJSON(response)
      if (!this.current(row.account) || this.views.get(row.target) !== row || row.attempt !== event.eventID) return
      const state = response.ok && /^[A-Za-z0-9_-]{43}$/u.test(body.ticket ?? '') ? 'available' : failure(response.status, body)
      if (state !== 'available') row.state = state
      await this.desktop({ action: 'reply', handle: row.handle, document: event.document, challenge: event.challenge,
        ...(state === 'available' ? { ticket: body.ticket } : { message: hints[state] ?? hints.unavailable }) })
    } catch {
      // A failed request can finish after a new document has authenticated or
      // the original view was closed. It must not hide or reply to that view.
      if (!this.current(row.account) || this.views.get(row.target) !== row || row.attempt !== event.eventID) return
      row.state = 'unavailable'
      await this.desktop({ action: 'reply', handle: row.handle, document: event.document, challenge: event.challenge, message: hints.unavailable }).catch(() => {})
    }
  }
  startPump() {
    if (this.timer || this.pumping || this.closed) return
    this.timer = setTimeout(() => { this.timer = null; void this.pump() }, 250); this.timer.unref?.()
  }
  async pump() {
    if (this.closed || this.pumping) return
    this.pumping = true
    try {
      if (!await this.account()) return
      await Promise.all([...this.views.values()].map(async row => {
        const result = await this.desktop({ action: 'events', handle: row.handle })
        if (!this.current(row.account) || this.views.get(row.target) !== row) return
        if (result.state === 'closed') { this.views.delete(row.target); return }
        for (const event of result.events ?? []) {
          if (event.type === 'authorization-required') void this.authorize(row, event)
          else if (event.type === 'ready') row.state = 'ready'
          else if (event.type === 'session-expired') row.state = 'connecting'
          else if (event.type === 'host-error') row.state = 'unavailable'
        }
      }))
    } catch { /* The native heartbeat expires abandoned views if the Host dies. */ }
    finally { this.pumping = false; if (this.views.size) this.startPump() }
  }
  async dispose() { this.closed = true; clearTimeout(this.timer); await this.reset() }
}
