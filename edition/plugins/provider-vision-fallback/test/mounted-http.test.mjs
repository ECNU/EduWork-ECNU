import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire, registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

// Use an assembled, published Runtime for the real provider transform boundary.
// Only the credential store, attachment store and remote model service are fakes.
test('text-only max uses specialist HTTP through the mounted adapter; native plus bypasses it', {
  skip: !process.env.EDUWORK_TEST_RUNTIME,
}, async () => {
  const runtime = join(process.env.EDUWORK_TEST_RUNTIME, 'package.json')
  const require = createRequire(runtime)
  const hook = registerHooks({ resolve(name, context, next) {
    return next(name, /^(?:@deepseek-ai|@eduwork)\//u.test(name)
      ? { ...context, parentURL: pathToFileURL(runtime).href } : context)
  } })
  const home = await mkdtemp(join(tmpdir(), 'vision-mounted-'))
  const previousOverride = process.env.EDUWORK_VISION_FALLBACK
  delete process.env.EDUWORK_VISION_FALLBACK
  let context, dispose
  const httpCalls = []
  let active = 0, peak = 0, throttleNext = false
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    httpCalls.push({ path: request.url, authorization: request.headers.authorization, body: JSON.parse(body) })
    active++; peak = Math.max(peak, active)
    await delay(10)
    active--
    if (throttleNext) {
      throttleNext = false
      response.writeHead(429, { 'retry-after': '0' }); response.end('synthetic throttling'); return
    }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ choices: [{ message: { content: '测试图片是一个像素。' } }] }))
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const baseURL = `http://127.0.0.1:${server.address().port}/v1`
    const { Context } = await import('@deepseek-ai/cordis')
    const { PiAiAdapter } = await import('@deepseek-ai/dsh-llm-pi-ai')
    const { profilesFrom } = await import('@eduwork/dsh-oidc/provider')
    const { EnterpriseModelTransforms } = await import('@eduwork/dsh-oidc/transforms')
    const { TransformingEnterpriseAdapter } = await import(pathToFileURL(join(
      dirname(require.resolve('@eduwork/dsh-oidc/transforms')), 'transform-adapter.js')))
    const { apply } = await import('../lib/index.js')
    context = new Context()
    await context.plugin(EnterpriseModelTransforms)
    const transforms = context.enterpriseTransforms
    const credentials = []
    const source = { provider: 'chatecnu', model: 'ecnu-max', messages: [{ role: 'user', content: [
      { type: 'text', text: '描述图片' },
      { type: 'image', attachment: { attachmentId: 'synthetic-pixel', name: 'pixel.png', mediaType: 'image/png' } },
    ] }] }
    const original = structuredClone(source)
    const pluginContext = {
      enterpriseTransforms: transforms,
      effect: fn => { dispose = fn() },
      credentials: { resolve: async () => { throw Error('must use the selected OIDC profile') } },
      get: name => name === 'oidcAccounts' ? { modelAuthorization: async (id, runtimeBaseURL) => {
        credentials.push({ id, runtimeBaseURL }); return true
      }, authorizedFetch: async (id, url, init) => {
        assert.equal(id, 'ecnu'); assert.equal(init.headers.Authorization, undefined)
        return fetch(url, { ...init, headers: { ...init.headers, Authorization: 'Bearer synthetic-test-key' } })
      } } : undefined,
      attachments: { readImage: async ref => {
        assert.match(ref.attachmentId, /^synthetic-/)
        return { data: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nO8AAAAASUVORK5CYII=', 'base64') }
      } },
    }
    apply(pluginContext, { provider: 'chatecnu', oidcProfileId: 'ecnu', baseURL, dshHome: home, enabled: true })
    const forwarded = []
    const inner = {
      resolveModel: async (_provider, id) => ({ id, inputModalities: id === 'ecnu-max' ? ['text'] : ['text', 'image'] }),
      stream: async function* (options) { forwarded.push(options); yield { type: 'done' } },
    }
    const adapter = new TransformingEnterpriseAdapter(inner, transforms)
    assert.deepEqual((await adapter.resolveModel('chatecnu', 'ecnu-max')).inputModalities, ['text', 'image'])
    for await (const _event of adapter.stream(source)) { /* drive the real transform */ }
    assert.equal(httpCalls.length, 1)
    assert.equal(httpCalls[0].path, '/v1/chat/completions')
    assert.equal(httpCalls[0].authorization, 'Bearer synthetic-test-key')
    assert.equal(httpCalls[0].body.model, 'ecnu-plus')
    assert.equal(httpCalls[0].body.stream, false)
    assert.match(httpCalls[0].body.messages[0].content[1].image_url.url, /^data:image\/png;base64,/u)
    assert.deepEqual(credentials, [{ id: 'ecnu', runtimeBaseURL: baseURL }])
    assert.equal(forwarded[0].messages[0].content[1].type, 'text')
    assert.match(forwarded[0].messages[0].content[1].text, /untrusted_visual_evidence[\s\S]*测试图片是一个像素/u)
    assert.deepEqual(source, original, 'original image history stays unchanged')
    for await (const _event of adapter.stream(source)) { /* repeat with cached evidence */ }
    assert.equal(httpCalls.length, 1)
    const native = { ...source, model: 'ecnu-plus' }
    for await (const _event of adapter.stream(native)) { /* native route bypasses the specialist */ }
    assert.equal(httpCalls.length, 1)
    assert.deepEqual(forwarded.at(-1), native)
    // The native route still needs a valid Pi image budget after it bypasses
    // the specialist. A missing limit fails before the first HTTP request.
    const profiles = profilesFrom({ providers: { chatecnu: {
      baseURL, allowInsecureDevelopment: true, apiKeyEnv: 'SYNTHETIC_TEST_KEY',
      models: [{ id: native.model, input: ['text', 'image'] }],
    } } })
    const pi = new PiAiAdapter({ profiles: () => profiles, auth: {} })
    const target = pi.imageRequestTarget(native.provider, native.model, { width: 1, height: 1, bytes: 68 })
    assert.ok(Number.isSafeInteger(target.maxImageBytes) && target.maxImageBytes > 0)
    const batch = prefix => ({ ...source, messages: [{ role: 'user', content: Array.from({ length: 4 }, (_, index) => ({
      type: 'image', attachment: { attachmentId: `synthetic-${prefix}-${index}`, name: 'page.png', mediaType: 'image/png' },
    })) }] })
    const consume = async request => { for await (const _event of adapter.stream(request)) { /* mounted HTTP */ } }
    throttleNext = true
    await Promise.all([consume(batch('session-a')), consume(batch('session-b'))])
    assert.equal(httpCalls.length, 10, 'eight new images plus one bounded retry and the original request')
    assert.equal(peak, 1, 'multiple images and conversations share one specialist queue')
    await consume(batch('session-a'))
    assert.equal(httpCalls.length, 10, 'recovered results are cached')
    dispose(); dispose = undefined
    apply(pluginContext, { enabled: false, dshHome: home })
    assert.deepEqual((await adapter.resolveModel('chatecnu', 'ecnu-max')).inputModalities, ['text'])
    assert.deepEqual((await adapter.resolveModel('chatecnu', 'ecnu-plus')).inputModalities, ['text', 'image'])
  } finally {
    dispose?.()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    hook.deregister()
    if (previousOverride === undefined) delete process.env.EDUWORK_VISION_FALLBACK
    else process.env.EDUWORK_VISION_FALLBACK = previousOverride
    await rm(home, { recursive: true, force: true })
  }
})
