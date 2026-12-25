import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { adaptSettings, buildBrowserOverlay, checkOverlayFiles } from '../adapters/browser/build.mjs'

const core = process.env.EDUWORK_CORE_ROOT
const runtime = process.env.EDUWORK_TEST_RUNTIME
assert.ok(core && runtime, 'Select the pinned core and assembled school Runtime')
const overlay = new URL('../adapters/browser/overlay/', import.meta.url)
const browser = join(resolve(runtime), 'node_modules/@eduwork/dsh-browser-upstream')

test('browser overlay is reproducible and rejects missing or ambiguous source anchors', async () => {
  await buildBrowserOverlay({ core, check: true })
  const anchor = "export const SIDEBAR_SETTINGS = 'eduwork-browser'"
  assert.throws(() => adaptSettings(''), /exactly once/)
  assert.throws(() => adaptSettings(anchor + '\n' + anchor), /exactly once/)
})

test('school assembly changes only the frontend helper, compiled client and expected manifest peers', async () => {
  await checkOverlayFiles(fileURLToPath(overlay))
  const original = join(core, 'dsh-plugins/browser-upstream')
  const manifest = JSON.parse(await readFile(join(original, 'package.json'), 'utf8'))
  const identity = JSON.parse(await readFile(join(dirname(resolve(runtime)), 'assembly.json'), 'utf8'))
  assert.equal(identity.dshVersion, '0.3.0-rc.5')
  assert(!identity.externalPackages.some(row => row.name === manifest.name))
  const peers = manifest.peerDependencies
  for (const name of Object.keys(peers)) if (name.startsWith('@deepseek-ai/dsh-')) peers[name] = identity.dshVersion
  peers['@deepseek-ai/schemastery'] = '3.20.1'
  manifest.private = true
  assert.deepEqual(JSON.parse(await readFile(join(browser, 'package.json'), 'utf8')), manifest)
  const files = async root => (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter(row => row.isFile()).map(row => join(row.parentPath, row.name).slice(root.length + 1).replaceAll('\\', '/'))
    .filter(path => !path.startsWith('test/') && !path.startsWith('node_modules/')).sort()
  const expected = [...new Set([...(await files(original)), 'lib/client.js'])].sort()
  assert.deepEqual(await files(browser), expected)
  for (const file of expected) {
    if (['package.json', 'lib/client.js', 'lib/sidebar-client.js'].includes(file)) continue
    assert.deepEqual(await readFile(join(browser, file)), await readFile(join(original, file)), 'Unexpected browser modification: ' + file)
  }
  assert.deepEqual(await readFile(join(browser, 'lib/sidebar-client.js')), await readFile(new URL('lib/sidebar-client.js', overlay)))
})

test('the school client binds the width setting without waiting for the plugin inventory', async () => {
  const source = await readFile(join(browser, 'lib/client.js'), 'utf8')
  let registration
  const cleanups = [], calls = [], settingsRows = []
  const form = { getSnapshot: () => ({ value: { sidebarWidth: 'sidebar' } }), subscribe: () => () => {}, set: (key, value) => calls.push(['set', key, value]) }
  const globals = {
    window: { __ModuleLoader__: { load: row => { registration = row } } },
    eduworkSidebarBrowser: { onRequest: () => () => {} },
    dshDesktop: { browser: {} }, console,
    document: { createElement: () => ({ remove() {} }), head: { append() {} }, querySelectorAll: () => [], documentElement: {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
  }
  runInNewContext(source, globals)
  assert.equal(registration.id, '@eduwork/dsh-browser-upstream')
  const client = registration.factory(name => {
    assert.ok(['react', '@deepseek-ai/dsh-client-ui-primitives'].includes(name), 'Unexpected client dependency: ' + name)
    return {}
  })
  const context = {
    effect: fn => { const stop = fn(); if (stop) cleanups.push(stop) },
    locale: { register: () => () => {}, bind: () => value => value },
    sidebarRight: { mounted: { subscribe: () => () => {} } }, workspaces: {}, sessions: {},
    remote: { pluginManager: { listPlugins: () => { calls.push(['unexpected inventory lookup']); return new Promise(() => {}) } } },
    configForms: {
      describe: () => ({
        getSnapshot: () => ({ view: { namespaces: [{ ns: 'ecnu-browser', value: form.getSnapshot().value }] } }),
        subscribe: () => () => {}, ensure: async () => {},
      }),
      get: id => { calls.push(['get', id]); assert.equal(id, 'ecnu-browser'); return form },
    },
    slots: { inject: (_slot, fn) => fn(), register: row => { settingsRows.push(row); return () => {} } },
  }
  await client.apply(context, { sidebarWidth: { getSnapshot: () => 'sidebar', subscribe: () => () => {} } })
  await new Promise(resolve => setImmediate(resolve))
  const row = settingsRows.find(row => row.id === 'eduwork-sidebar-browser-width')
  assert.ok(row, 'The width settings row must be registered')
  const injected = row.inject()
  assert.equal(injected.hooks.settings, form)
  await injected.choose('desktop'); await injected.choose('sidebar')
  assert.deepEqual(calls, [['get', 'ecnu-browser'], ['set', 'sidebarWidth', 'desktop'], ['set', 'sidebarWidth', 'sidebar']])
  for (const stop of cleanups.reverse()) stop()
})
