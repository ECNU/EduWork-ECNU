import { createHash, randomUUID } from 'node:crypto'

export function configuration(raw = {}) {
  if (!raw.origin || !raw.profileID) return null
  const url = new URL(raw.origin)
  if (url.origin !== raw.origin || !(url.protocol === 'https:' || raw.allowInsecureDevelopment === true && url.protocol === 'http:')) throw Error('Invalid platform origin')
  return { origin: url.origin, profileID: raw.profileID, allowInsecureDevelopment: raw.allowInsecureDevelopment === true,
    announcements: raw.announcements !== false }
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
  constructor({ accounts, config, now = () => performance.now() }) {
    this.accounts = accounts; this.config = configuration(config); this.now = now
    this.generation = 0; this.scope = null; this.lease = randomUUID(); this.closed = false
    this.rows = []; this.readAt = 0; this.fetched = -Infinity; this.noticeState = 'idle'; this.noticePending = null
  }
  async reset() {
    this.generation++; this.scope = null; this.lease = randomUUID(); this.rows = []; this.fetched = -Infinity; this.noticePending = null
  }
  async account() {
    if (this.closed || !this.config) return null
    const generation = this.generation
    const authorization = await this.accounts.accountIdentity?.(this.config.profileID)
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
    if (!account) return { state: this.config ? 'not_connected' : 'disabled' }
    return { state: 'available', lease: account.lease, scope: account.scope }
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
  async dispose() { this.closed = true; await this.reset() }
}
