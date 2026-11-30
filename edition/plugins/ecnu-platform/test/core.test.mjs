import test from 'node:test'
import assert from 'node:assert/strict'
import { PlatformController, notifications, failure, configuration } from '../lib/core.js'

const response = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
const message = (id = 1, expires_at = '2030-01-01T00:01:00Z', content = '合成公告') => ({ id, content, expires_at, updated_at: '2030-01-01T00:00:00Z' })
const studio = (id = 'music') => ({ id, title: '服务端标题 ' + id, description: '合成 Studio', entry_url: '/html/embedded/#/' + id, required_scopes: ['server.decides'] })
const notices = rows => ({ server_time: '2030-01-01T00:00:00Z', notifications: rows })
function fixture(t) {
  let time = 0, subject = 'synthetic-user', scopes = ['worker.bootstrap.read', 'web.embed.translate', 'web.embed.music', 'llm:invoke'], send = async () => response(notices([message()]))
  let catalogSend = async () => response({ studios: [studio('music'), studio('paper-translation'), studio('diagram-lab')] })
  const requests = [], native = [], events = []
  const controller = new PlatformController({ config: { origin: 'https://example.test', profileID: 'school' }, now: () => time,
    accounts: { accountAuthorization: async () => subject ? ({ accountID: subject, subject, scopes }) : null,
      accountUserInfo: async () => subject ? ({ accountID: subject, subject, preferredUsername: 'school-' + subject }) : null,
      authorizedFetch: async (...args) => { requests.push(args); return args[1].endsWith('/embed/studios') ? catalogSend(...args) : send(...args) } },
    desktop: async body => { native.push(body); return body.action === 'open' ? { supported: true, handle: 'synthetic-handle' } : body.action === 'events' ? { state: 'available', events: events.splice(0) } : { supported: true, state: 'available' } },
  })
  t.after(() => controller.dispose())
  return { controller, requests, native, events, catalogSend: value => { catalogSend = value }, time: value => { time = value }, account: value => { subject = value }, scopes: value => { scopes = value }, send: value => { send = value } }
}
test('notification response is direct, preserves server order and rejects malformed/duplicate records', () => {
  assert.deepEqual(notifications(notices([message(2), message(1), message(3, '2029-12-31T23:59:59Z')])).map(row => row.id), [2, 1])
  assert.throws(() => notifications({ data: notices([]) }))
  assert.throws(() => notifications(notices([message(1), message(1)])))
  assert.throws(() => notifications({ server_time: '2030-01-01', notifications: [] }))
})
test('successful empty response replaces notices; failed response retains only unexpired entries', async t => {
  const f = fixture(t), { lease } = await f.controller.state()
  assert.equal((await f.controller.announcements({ lease })).rows.length, 1)
  f.time(15000); f.send(async () => new Response('{}', { status: 503 }))
  const failed = await f.controller.announcements({ lease, refresh: true })
  assert.equal(failed.state, 'unavailable'); assert.equal(failed.rows[0].remainingMs, 45000)
  f.time(61000); assert.equal((await f.controller.announcements({ lease })).rows.length, 0)
  f.time(90000); f.send(async () => response(notices([])))
  assert.deepEqual((await f.controller.announcements({ lease, refresh: true })).rows, [])
})
test('logout drops in-flight announcements; another account cannot inherit them', async t => {
  const f = fixture(t), { lease } = await f.controller.state(); let release
  f.send(() => new Promise(resolve => { release = resolve }))
  const pending = f.controller.announcements({ lease }); await new Promise(resolve => setImmediate(resolve))
  f.account(null); await f.controller.reset(); release(response(notices([message()])))
  assert.equal((await pending).state, 'not_connected')
  f.account('other'); f.send(async () => response(notices([])))
  const state = await f.controller.state(); assert.notEqual(state.lease, lease)
  assert.equal((await f.controller.announcements({ lease: state.lease })).rows.length, 0)
})
test('default reads and refreshes coalesce and use exact Host GET capability', async t => {
  const f = fixture(t), { lease } = await f.controller.state()
  await Promise.all([f.controller.announcements({ lease }), f.controller.announcements({ lease, refresh: true })])
  assert.equal(f.requests.length, 1)
  assert.equal(f.requests[0][1], 'https://example.test/api/worker/v1/notifications')
  assert.deepEqual(f.requests[0][3], { serviceURL: f.requests[0][1] })
})
test('server directory alone determines visibility, including IDs and scopes unknown to the client', async t => {
  const f = fixture(t); f.scopes([]); const { lease } = await f.controller.state()
  assert.equal((await f.controller.open({ lease, target: 'diagram-lab' })).state, 'available')
  assert.equal(f.native.find(row => row.action === 'open').application.entryURL, 'https://example.test/html/embedded/#/diagram-lab')
  f.catalogSend(async () => response({ studios: [] })); f.time(15000)
  assert.deepEqual((await f.controller.catalog({ lease, refresh: true })).applications, [])
  assert.equal((await f.controller.open({ lease, target: 'diagram-lab' })).state, 'disabled')
  assert.equal(f.native.filter(row => row.action === 'close').length, 1)
})

test('opening is idempotent; tickets stay on Host/native path and bind to target/challenge', async t => {
  const f = fixture(t), { lease } = await f.controller.state()
  const results = await Promise.all([f.controller.open({ lease, target: 'music' }), f.controller.open({ lease, target: 'music' })])
  assert.equal(f.native.filter(row => row.action === 'open').length, 1)
  assert.equal(f.native.find(row => row.action === 'open').application.subject, 'school-synthetic-user')
  assert.equal(results[0].handle, results[1].handle)
  f.send(async () => response({ ticket: 'a'.repeat(43) }))
  const row = f.controller.views.get('music')
  await f.controller.authorize(row, { eventID: 'event', document: 2, challenge: 'c'.repeat(64) })
  const request = f.requests.at(-1)
  assert.equal(request[1], 'https://example.test/api/worker/v1/embed/tickets')
  assert.deepEqual(JSON.parse(request[2].body), { target: 'music', challenge: 'c'.repeat(64) })
  assert.equal(request[3].issuerServicePath, '/api/worker/v1/embed/tickets')
  assert.equal(f.native.at(-1).ticket, 'a'.repeat(43))
  assert.equal(JSON.stringify(results).includes('ticket'), false)
})
test('account change during ticket issuance never delivers the old result', async t => {
  const f = fixture(t), { lease } = await f.controller.state(); await f.controller.open({ lease, target: 'music' }); let release
  f.send(() => new Promise(resolve => { release = resolve }))
  const pending = f.controller.authorize(f.controller.views.get('music'), { eventID: 'event', document: 1, challenge: 'c'.repeat(64) })
  await new Promise(resolve => setImmediate(resolve)); await f.controller.reset(); release(response({ ticket: 'a'.repeat(43) })); await pending
  assert.equal(f.native.filter(row => row.action === 'reply').length, 0)
  assert.equal(f.native.filter(row => row.action === 'close').length, 1)
})
test('late authorization failures cannot hide a newer authenticated document', async t => {
  for (const failure of ['network', 'invalid-json']) await t.test(failure, async t => {
    const f = fixture(t), { lease } = await f.controller.state(); await f.controller.open({ lease, target: 'music' })
    let reject, resolve
    f.send(() => new Promise((success, failure) => { resolve = success; reject = failure }))
    const row = f.controller.views.get('music')
    const previous = f.controller.authorize(row, { eventID: 'previous', document: 1, challenge: 'a'.repeat(64) })
    await new Promise(resolve => setImmediate(resolve))
    f.send(async () => response({ ticket: 't'.repeat(43) }))
    await f.controller.authorize(row, { eventID: 'current', document: 2, challenge: 'b'.repeat(64) })
    f.events.push({ type: 'ready', document: 2 }); await f.controller.pump()
    assert.equal(row.state, 'ready')
    if (failure === 'network') reject(Error('Previous request failed'))
    else resolve(new Response('not JSON'))
    await previous
    assert.equal(row.state, 'ready')
    assert.deepEqual(f.native.filter(row => row.action === 'reply').map(row => row.document), [2])
    assert.equal((await f.controller.layout({ lease, handle: row.handle, bounds: { x: 0, y: 0, width: 640, height: 480 }, visible: true, revision: 1 })).state, 'available')
    assert.equal(f.native.at(-1).visible, true)
  })
})

test('late authorization failure cannot reply after its view was replaced', async t => {
  const f = fixture(t), { lease } = await f.controller.state(); await f.controller.open({ lease, target: 'music' })
  let reject
  f.send(() => new Promise((_resolve, failure) => { reject = failure }))
  const original = f.controller.views.get('music')
  const pending = f.controller.authorize(original, { eventID: 'previous-view', document: 1, challenge: 'a'.repeat(64) })
  await new Promise(resolve => setImmediate(resolve))
  await f.controller.close({ lease, handle: original.handle }); await f.controller.open({ lease, target: 'music' })
  const replacement = f.controller.views.get('music')
  assert.notEqual(replacement, original)
  reject(Error('Closed view request failed')); await pending
  assert.equal(replacement.state, 'connecting')
  assert.equal(f.native.filter(row => row.action === 'reply').length, 0)
})

test('current authorization failure still reports an unavailable view', async t => {
  const f = fixture(t), { lease } = await f.controller.state(); await f.controller.open({ lease, target: 'music' })
  f.send(async () => { throw Error('Current request failed') })
  const row = f.controller.views.get('music')
  await f.controller.authorize(row, { eventID: 'current', document: 1, challenge: 'a'.repeat(64) })
  assert.equal(row.state, 'unavailable')
  assert.equal(f.native.at(-1).action, 'reply')
  assert.equal(typeof f.native.at(-1).message, 'string')
})

test('native unsupported is distinct from auth failure; errors preserve server classification', async t => {
  const f = fixture(t); f.controller.desktop = async () => ({ supported: false }); const { lease } = await f.controller.state()
  assert.equal((await f.controller.open({ lease, target: 'paper-translation' })).state, 'desktop_required')
  assert.equal(failure(403, { code: 'insufficient_scope' }), 'authorization_required')
  assert.equal(failure(403, { code: 'access_denied' }), 'access_denied')
  assert.equal(failure(503), 'unavailable')
})
test('environment must be explicitly configured; insecure flag only permits HTTP', () => {
  assert.equal(configuration({}), null)
  assert.throws(() => configuration({ origin: 'http://example.test', profileID: 'x' }))
  assert.throws(() => configuration({ origin: 'ftp://example.test', profileID: 'x', allowInsecureDevelopment: true }))
  assert.equal(configuration({ origin: 'http://example.test', profileID: 'x', allowInsecureDevelopment: true }).origin, 'http://example.test')
})

test('directory is coalesced, memory-only, and errors do not masquerade as empty success', async t => {
  const f = fixture(t), { lease } = await f.controller.state()
  await Promise.all([f.controller.catalog({ lease }), f.controller.catalog({ lease })])
  assert.equal(f.requests.length, 1)
  assert.equal(f.requests[0][2].cache, 'no-store')
  f.catalogSend(async () => new Response('{}', { status: 503 })); f.time(15000)
  const failed = await f.controller.catalog({ lease, refresh: true })
  assert.equal(failed.state, 'unavailable'); assert.equal(failed.applications.length, 3)
  f.catalogSend(async () => new Response('broken error body', { status: 403 })); f.time(30000)
  assert.deepEqual(await f.controller.catalog({ lease, refresh: true }), { state: 'access_denied', applications: [] })
  const count = f.requests.length; f.time(120000); await f.controller.catalog({ lease })
  assert.equal(f.requests.length, count, '403 must not be automatically polled again')
})

test('a late directory response cannot reintroduce the previous account entries', async t => {
  const f = fixture(t), { lease } = await f.controller.state(); let release
  f.catalogSend(() => new Promise(resolve => { release = resolve }))
  const pending = f.controller.catalog({ lease }); await new Promise(resolve => setImmediate(resolve))
  f.account('another-user'); await f.controller.reset(); release(response({ studios: [studio()] }))
  assert.deepEqual(await pending, { state: 'not_connected', applications: [] })
  assert.deepEqual(f.controller.studios, [])
})

test('removing an entry during UserInfo lookup prevents opening the revoked page', async t => {
  const f = fixture(t), { lease } = await f.controller.state(); let release
  f.controller.accounts.accountUserInfo = () => new Promise(resolve => { release = resolve })
  const pending = f.controller.open({ lease, target: 'diagram-lab' }); await new Promise(resolve => setImmediate(resolve))
  f.catalogSend(async () => response({ studios: [] })); f.time(15000); await f.controller.catalog({ lease, refresh: true })
  release({ accountID: 'synthetic-user', subject: 'synthetic-user', preferredUsername: 'school-synthetic-user' })
  assert.equal((await pending).state, 'disabled')
  assert.equal(f.native.filter(row => row.action === 'open').length, 0)
})
