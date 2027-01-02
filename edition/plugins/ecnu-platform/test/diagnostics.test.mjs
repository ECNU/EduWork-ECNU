import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
const JSZip = createRequire(new URL('../../../adapters/ui/package.json', import.meta.url))('jszip')
import { DiagnosticReports } from '../lib/diagnostics.js'
import { PlatformController } from '../lib/core.js'
import { descriptors } from '../lib/typert-schemas.js'

const base = 'https://school.example.org'
const endpoint = base + '/api/worker/v1/diagnostics/reports'
const detail = endpoint + '/case_1'
const upload = detail + '/attachments/99'
const complete = detail + '/complete'
const draft = { id: 'case_1', state: 'DRAFT', attachments: [{ id: 99 }] }
const scopes = ['diagnostics.write', 'diagnostics.read']
const description = '预览失败'
const json = (value, status = 200) => new Response(JSON.stringify(value), { status })
const defaults = { origin: base, profileID: 'school', diagnosticReports: true }
const owner = accountID => ({ profileID: 'school', accountID, scopes })
const schema = descriptors.find(row => row.method === 'platformDiagnostics')
async function sample(crashes) {
  const zip = new JSZip()
  if (crashes !== undefined) zip.file('metadata/crashes.json', crashes)
  zip.file('summary.json', JSON.stringify({ product: 'EduWork', version: '0.4.16', shell: 'electron',
    system: { platform: 'win32', arch: 'x64', node: '24.0.0', release: 'sensitive' },
    configuration: { valid: true, secret: 'sensitive' }, privacy: { includesProjectFiles: false, includesCredentialStore: false },
    files: ['host.log', 'update.log', 'host.log.1', 'other.log'].map(name => ({ name: 'logs/' + name, status: 'included' })) }))
  zip.file('logs/host.log', '2026-12-12T13:00:00Z ERROR FILE_NOT_FOUND https://sensitive.example.org\n{\n"messages":[{"content":"sensitive ERR_PRIVATE_RESEARCH_ABSTRACT STUDENT202604010092_NOTE_INVALID.pdf"}]\n}\nBearer sensitive')
  zip.file('logs/update.log', '\0ERROR SECRET_FAILURE')
  zip.file('logs/host.log.1', 'HTTP 429 sensitive')
  zip.file('logs/other.log', 'OTHER_ERROR')
  zip.file('components.json', '[{"name":"@eduwork/dsh-oidc","version":"0.3.5"},{"name":"sensitive","version":"0.1.0"}]')
  zip.file('update-status.json', '{"message":"sensitive","policy":"stable"}')
  zip.file('configuration.json', '{"apiKey":"sensitive"}')
  return { phase: 'exported', version: '0.4.16', shell: 'electron', archive: await zip.generateAsync({ type: 'base64' }) }
}
function fixture(t, config = defaults) {
  const f = { now: 100, auth: owner('a'), calls: [], exports: 0 }
  const accounts = {
    accountAuthorization: async () => f.auth,
    callBackend: async (method, profile) => {
      assert.equal(method, 'createGatewayScope')
      assert.equal(profile, 'school')
      return { open: signal => {
        f.session = new AbortController()
        const bound = AbortSignal.any([signal, f.session.signal])
        return { signal: bound, assertCurrent: () => bound.throwIfAborted(), close: () => f.session.abort() }
      } }
    },
    async authorizedFetch(profile, url, init, grant) {
      f.calls.push({ url, init, grant })
      assert.equal(profile, 'school')
      assert.equal(init.redirect, 'error')
      assert.equal(init.signal.aborted, false)
      assert.deepEqual(grant, init.method === 'GET' ? { serviceURL: url } : { issuerServicePath: new URL(url).pathname })
      const override = await f.respond?.(url, init)
      if (override) return override
      if (url === endpoint) return json(draft, 201)
      if (url === detail) return json(draft)
      if (url === upload) return json({ id: 99, uploaded: true, size: init.body.length })
      if (url === complete) return json({ id: draft.id, state: 'CHECKING' })
      throw Error('unexpected URL')
    },
  }
  f.platform = new PlatformController({ accounts, config })
  const service = f.service = new DiagnosticReports(f.platform, async () => { f.exports++; return f.collect ? f.collect() : sample() }, () => f.now)
  t.after(() => service.dispose())
  f.open = async () => {
    const value = await service.run({ action: 'inspect' })
    assert.ok(schema.result.schema.safeParse(value).success)
    f.ticket = { lease: value.lease, handle: value.handle }
    return value
  }
  f.run = (action = 'send', overrides) => service.run({ action, ...f.ticket, consent: true, ...(action === 'send' && { description }), ...overrides })
  return f
}

test('explicit consent, owner-only typed input and strict output without file or credential transport', async t => {
  const f = fixture(t)
  const input = schema.parameters[0].codec.schema
  assert.equal((await f.open()).state, 'ready')
  const request = { action: 'send', ...f.ticket, consent: true, description }
  assert.ok(input.safeParse(request).success)
  for (const bad of [{ consent: false }, { description: '' }, { description: 'x'.repeat(4001) }, { url: base }, { path: 'test' }, { archive: 'bytes' }, { reportID: 88 }]) {
    assert.equal(input.safeParse({ ...request, ...bad }).success, false)
  }
  for (const key of ['archive', 'token', 'accountID', 'url']) assert.equal(schema.result.schema.safeParse({ state: 'ready', [key]: 'sensitive' }).success, false)
  assert.equal((await f.run('send', { consent: false })).state, 'consent_required')
  assert.equal((await f.run('send', { handle: randomUUID() })).state, 'stale')
  assert.equal(f.exports, 0)
  assert.deepEqual(f.calls, [])
})
test('disabled, insecure, signed out and incomplete scopes never collect or transmit', async t => {
  for (const config of [{ ...defaults, diagnosticReports: false }, { ...defaults, origin: 'http://example.org', allowInsecureDevelopment: true }]) {
    assert.equal((await fixture(t, config).open()).state, 'disabled')
  }
  const f = fixture(t)
  f.auth = null
  assert.equal((await f.open()).state, 'not_connected')
  for (const granted of [[], scopes.slice(0, 1), scopes.slice(1)]) {
    f.auth = { ...owner('a'), scopes: granted }
    assert.equal((await f.open()).state, 'authorization_required')
  }
  assert.equal(f.exports, 0)
  assert.deepEqual(f.calls, [])
})
test('filtered ZIP, exact bytes and SHA, POST grant, one-time ticket and checking receipt', async t => {
  const f = fixture(t)
  await f.open()
  assert.deepEqual(await f.run(), { state: 'checking', reportID: 'case_1' })
  assert.deepEqual(f.calls.map(c => c.url), [endpoint, upload, complete])
  const [create, send, finish] = f.calls.map(c => c.init)
  const data = JSON.parse(create.body)
  assert.equal(data.consent, true)
  assert.equal(data.description, description)
  assert.deepEqual(data.attachments, [{ name: 'diagnostic.zip', size: send.body.length, sha256: createHash('sha256').update(send.body).digest('hex') }])
  assert.equal(send.headers['content-type'], 'application/octet-stream')
  assert.equal(finish.body, '{}')
  assert.ok(Buffer.isBuffer(send.body))
  const zip = await JSZip.loadAsync(send.body, { checkCRC32: true })
  const keys = Object.keys(zip.files)
  assert.deepEqual(keys.sort(), ['host-previous.log', 'host.log', 'summary.log'])
  const body = (await Promise.all(keys.map(k => zip.file(k).async('text')))).join('\n')
  assert.match(body, /FILE_NOT_FOUND/)
  assert.match(body, /HTTP 429/)
  assert.match(body, /@eduwork\/dsh-oidc/)
  assert.doesNotMatch(body, /sensitive|OTHER_ERROR|SECRET_FAILURE|ERR_PRIVATE|STUDENT|Bearer|messages|apiKey/i)
  assert.equal((await f.run()).state, 'stale')
  assert.equal((await f.open()).state, 'ready')
  assert.equal(f.exports, 1)
})
async function submittedSummary(t, crashes) {
  const f = fixture(t)
  f.collect = () => sample(crashes)
  await f.open()
  assert.deepEqual(await f.run(), { state: 'checking', reportID: 'case_1' })
  const zip = await JSZip.loadAsync(f.calls.find(call => call.url === upload).init.body, { checkCRC32: true })
  assert.deepEqual(Object.keys(zip.files).sort(), ['host-previous.log', 'host.log', 'summary.log'])
  const summary = await zip.file('summary.log').async('text')
  assert.doesNotMatch(summary, /sensitive|private|token|pid|stack|document\.pdf/i)
  return JSON.parse(summary)
}

test('school report reconstructs typed crash and memory evidence without copying raw diagnostics', async t => {
  const time = '2026-12-01T10:11:12.000Z'
  const sample = { at: Date.parse(time) - 1000, node: '24.1.0', rss: 120, heapUsed: 45 }
  const result = await submittedSummary(t, JSON.stringify({
    schemaVersion: 1, path: 'private', reports: [
      { source: 'host', phase: 'running', time, version: '0.5.0', code: 5, dshVersion: '0.3.0-rc.5', shellPid: 88, stack: 'private',
        indicators: ['fatal-error', 'sensitive'], electron: '1.2-private.1' },
      { source: 'private', phase: 'running', time }, { source: 'main', phase: 'startup', time: '2026-02-31T00:00:00.000Z' },
    ],
    hostExits: [
      { time, pid: 51, durationMs: 124, code: null, signal: 'SIGTERM', freeBytes: -3, totalBytes: 'private',
        stderrIndicators: ['heap-out-of-memory', 'private'], sample: { ...sample, heapTotal: 'private', external: 2.5, token: 'sensitive' } },
      { time, code: 4294967296 }, { time, code: null, signal: 'SIGPRIVATE' },
    ],
    legacyHostExits: [{ startedAt: time, code: -1073741819, version: '0.4.16', message: 'document.pdf' }],
  }))
  assert.deepEqual(result.crashes, {
    reports: [{ time, source: 'host', phase: 'running', version: '0.5.0', code: 5, dshVersion: '0.3.0-rc.5', indicators: ['fatal-error'] }],
    hostExits: [{ time, signal: 'SIGTERM', durationMs: 124, stderrIndicators: ['heap-out-of-memory'], sample }],
    legacyHostExits: [{ startedAt: time, code: -1073741819, version: '0.4.16' }],
  })
})

test('old, malformed, unknown and oversized crash sections do not block submission', async t => {
  for (const data of [undefined, '{', '{"schemaVersion":2}', ' '.repeat(65536) + '{"schemaVersion":1}']) {
    assert.equal((await submittedSummary(t, data)).crashes, undefined)
  }
  const rows = Array(40).fill({ time: '2026-12-01T10:11:12.000Z', source: 'renderer', phase: 'startup', code: 0 })
  const { crashes } = await submittedSummary(t, JSON.stringify({ schemaVersion: 1, reports: rows, hostExits: rows, legacyHostExits: rows }))
  assert.deepEqual([crashes.reports.length, crashes.hostExits.length, crashes.legacyHostExits.length], [10, 20, 20])
})

test('lost create replays identical JSON, lost upload checks original report then reuses original bytes', async t => {
  const f = fixture(t)
  let count = 0
  f.respond = url => { if (url === endpoint && count++ === 0 || url === upload && count++ === 2) throw Error('timeout') }
  await f.open()
  assert.equal((await f.run()).state, 'unavailable')
  assert.equal((await f.run('retry')).state, 'unavailable')
  assert.equal((await f.run('retry')).state, 'checking')
  assert.deepEqual(f.calls.map(c => c.url), [endpoint, endpoint, upload, detail, upload, complete])
  assert.equal(f.calls[0].init.body, f.calls[1].init.body)
  assert.deepEqual(f.calls[2].init.body, f.calls[4].init.body)
  assert.equal(f.exports, 1)
})
for (const state of ['DRAFT', 'CHECKING', 'RECEIVED', 'DUPLICATE']) test('lost complete checks ' + state + ' without duplicate upload', async t => {
  const f = fixture(t)
  let failed = false
  f.respond = url => {
    if (url === complete && !failed) { failed = true; throw Error('offline') }
    if (url === detail) return json({ ...draft, state })
  }
  await f.open()
  assert.equal((await f.run()).pending, true)
  assert.equal((await f.run('retry')).state, ['DRAFT', 'CHECKING'].includes(state) ? 'checking' : 'submitted')
  assert.deepEqual(f.calls.map(c => c.url), [endpoint, upload, complete, detail, ...(state === 'DRAFT' ? [complete] : [])])
})
test('known rejected attachment is never represented as available', async t => {
  const f = fixture(t)
  f.respond = () => json({ id: 1, state: 'RECEIVED', attachments: [{ state: 'REJECTED' }] })
  await f.open()
  assert.equal((await f.run()).state, 'rejected')
  assert.equal(f.calls.length, 1)
})
test('reject malformed IDs and mismatched acknowledgments before sending the next request', async t => {
  for (const record of [{ ...draft, id: '..' }, { ...draft, attachments: [{ id: 'x/%2e%2e' }] }, { ...draft, attachments: [] }, { ...draft, state: 'UNKNOWN' }]) {
    const f = fixture(t)
    f.respond = () => json(record)
    await f.open()
    assert.equal((await f.run()).state, 'unexpected_response')
    assert.equal(f.calls.length, 1)
  }
  const f = fixture(t)
  f.respond = url => url === upload ? json({ id: 99, size: 1, uploaded: true }) : null
  await f.open()
  assert.equal((await f.run()).state, 'unexpected_response')
  assert.equal(f.calls.length, 2)
})
test('HTTP failures stay local, no hidden retry, no server response details leaked', async t => {
  for (const [status,state] of [[400,'invalid_request'],[401,'not_connected'],[403,'access_denied'],[404,'not_found'],[413,'too_large'],[415,'unsupported'],[429,'rate_limited'],[503,'unavailable']]) {
    const f = fixture(t)
    f.respond = () => json({ message: 'secret' }, status)
    await f.open()
    assert.deepEqual(await f.run(), { state, pending: true })
    assert.equal(f.calls.length, 1)
    assert.equal((await f.run('discard')).state, 'discarded')
    assert.equal((await f.open()).state, 'ready')
  }
})
test('account switch cannot resume another user’s report; old lease cannot submit', async t => {
  const f = fixture(t)
  f.respond = () => json({}, 503)
  await f.open()
  const old = f.ticket
  await f.run()
  f.auth = owner('b')
  f.service.reset()
  await f.platform.reset()
  assert.equal((await f.open()).state, 'ready')
  assert.equal((await f.run('retry', old)).state, 'stale')
  f.auth = owner('a')
  f.service.reset()
  await f.platform.reset()
  const restored = await f.open()
  assert.equal(restored.state, 'pending')
  assert.equal(restored.description, description)
  assert.equal(f.calls.length, 1)
  f.now += 86400000
  assert.equal((await f.open()).state, 'ready')
})
test('deferred desktop export, double submit, account reset and binary abort', async t => {
  const f = fixture(t)
  await f.open()
  let resume
  const collecting = new Promise(start => { f.collect = () => new Promise(resolve => { resume = resolve; start() }) })
  const job = f.run()
  await collecting
  assert.equal((await f.run()).state, 'busy')
  f.service.reset()
  resume(await sample())
  assert.equal((await job).state, 'not_connected')
  assert.equal(f.calls.length, 0)
  f.collect = undefined
  await f.open()
  f.respond = (url, init) => {
    if (url === upload) {
      f.service.reset()
      assert.equal(init.signal.aborted, true)
    }
  }
  assert.equal((await f.run()).state, 'not_connected')
  assert.equal(f.calls.length, 2)
})
test('Gateway rotation during asynchronous dispatch prevents sending with a replacement token', async t => {
  const f = fixture(t)
  await f.open()
  const sent = []
  f.platform.accounts.authorizedFetch = async (_profile, _url, init) => {
    await Promise.resolve()
    f.auth = owner('b')
    f.session.abort()
    init.signal.throwIfAborted()
    sent.push(init.body)
    return json(draft)
  }
  assert.equal((await f.run()).state, 'not_connected')
  assert.deepEqual(sent, [])
})
test('credential rotation during the first check only rechecks status and never collects or submits', async t => {
  for (const action of ['inspect', 'send']) {
    for (const [current, state] of [[owner('a'), 'credential_changed'], [{ ...owner('a'), scopes: [] }, 'authorization_required'], [null, 'not_connected']]) {
      const f = fixture(t)
      if (action === 'send') await f.open()
      let checks = 0
      f.platform.accounts.accountAuthorization = async () => {
        if (++checks === 1) {
          f.service.invalidateActive()
          return f.auth
        }
        return current
      }
      assert.deepEqual(await (action === 'inspect' ? f.open() : f.run()), { state })
      assert.equal(checks, 2)
      assert.equal(f.exports, 0)
      assert.deepEqual(f.calls, [])
    }
  }
})
test('credential rotation on the same account aborts safely and keeps the draft without a login loop', async t => {
  const f = fixture(t)
  await f.open()
  f.respond = url => { if (url === upload) f.service.invalidateActive() }
  assert.deepEqual(await f.run(), { state: 'credential_changed', pending: true })
  f.respond = undefined
  assert.equal((await f.run('retry')).state, 'checking')
  assert.equal(f.exports, 1)
})
test('explicit missing grant is different from server denial', async t => {
  const f = fixture(t)
  await f.open()
  f.respond = () => json({ code: 'insufficient_scope' }, 403)
  assert.equal((await f.run()).state, 'authorization_required')
})
test('bad or unsupported exports never create a report', async t => {
  const f = fixture(t)
  await f.open()
  for (const archive of ['not-a-zip', 'UEsDBA==']) {
    f.collect = async () => ({ phase: 'exported', version: '0.4.16', shell: 'electron', archive })
    assert.equal((await f.run()).state, 'export_failed')
  }
  assert.equal(f.calls.length, 0)
})
