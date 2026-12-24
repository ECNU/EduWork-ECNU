import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
const core = process.env.EDUWORK_CORE_ROOT
const runtime = process.env.EDUWORK_TEST_RUNTIME
assert.ok(core && runtime, 'Select the pinned core and assembled school Runtime')
const browser = join(resolve(runtime), 'node_modules/@eduwork/dsh-browser-upstream')

test('school browser reuses the complete public implementation and compiled client', async () => {
  const original = join(core, 'dsh-plugins/browser-upstream')
  const manifest = JSON.parse(await readFile(join(original, 'package.json'), 'utf8'))
  const installed = JSON.parse(await readFile(join(browser, 'package.json'), 'utf8'))
  assert.equal(installed.name, manifest.name)
  assert.equal(installed.version, manifest.version)
  assert.equal(installed.peerDependencies['@deepseek-ai/dsh-tools'], '0.3.0-rc.5')
  const files = async root => (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter(row => row.isFile()).map(row => join(row.parentPath, row.name).slice(root.length + 1).replaceAll('\\', '/'))
    .filter(path => !path.startsWith('test/') && !path.startsWith('node_modules/')).sort()
  const expected = [...new Set([...(await files(original)), 'lib/client.js'])].sort()
  assert.deepEqual(await files(browser), expected)
  for (const file of expected) {
    if (['package.json', 'lib/client.js'].includes(file)) continue
    assert.deepEqual(await readFile(join(browser, file)), await readFile(join(original, file)), 'Unexpected browser modification: ' + file)
  }
})

test('actual core client reads and registers the school namespace and writes the same settings form', async () => {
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
    remote: { pluginManager: { listPlugins: async () => [
      { moduleName: '@eduwork/dsh-browser-upstream', enabled: false, fiberPhase: 'inactive', patchId: 'eduwork-browser' },
      { moduleName: '@eduwork/dsh-browser-upstream', enabled: true, fiberPhase: 'active', patchId: 'ecnu-browser' },
    ] } },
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
