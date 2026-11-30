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
    accounts: { accountIdentity: async () => subject ? ({ accountID: subject, subject, scopes }) : null,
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
test('environment must be explicitly configured; insecure flag only permits HTTP', () => {
  assert.equal(configuration({}), null)
  assert.throws(() => configuration({ origin: 'http://example.test', profileID: 'x' }))
  assert.throws(() => configuration({ origin: 'ftp://example.test', profileID: 'x', allowInsecureDevelopment: true }))
  assert.equal(configuration({ origin: 'http://example.test', profileID: 'x', allowInsecureDevelopment: true }).origin, 'http://example.test')
})
