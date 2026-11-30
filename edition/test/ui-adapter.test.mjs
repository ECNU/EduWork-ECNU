import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { packages } from '../adapters/ui/patches.mjs'

const distribution = JSON.parse(await readFile(new URL('../distribution.json', import.meta.url), 'utf8'))
const runtime = process.env.EDUWORK_TEST_RUNTIME
assert.ok(runtime, 'Select the pinned npm Runtime')
const require = createRequire(join(resolve(runtime), 'package.json'))
const { composeEntries } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-app-boot')))

test('school composition chooses one layout/workspace provider despite old saved activation', () => {
  const originals = Object.keys(packages).map(kind => ({ id: 'ui-' + kind, name: '@deepseek-ai/dsh-client-ui-' + kind }))
  const owned = distribution.plugins.filter(p => Object.values(packages).includes(p.name)).map(({ id, name, config }) => ({ id, name, config }))
  assert.equal(owned.length, 2)
  const retired = distribution.retiredPluginIds.filter(id => originals.some(p => p.id === id))
  assert.equal(retired.length, 2)
  const rows = composeEntries([
    [{ insert: originals }], [{ insert: owned }],
    distribution.patches.filter(p => originals.some(row => row.id === p.id)),
    originals.map(({ id }) => ({ id, disabled: false })),
    retired.map(id => ({ id, disabled: true })),
  ]).filter(p => !p.disabled)
  assert.deepEqual(rows.map(p => p.name).sort(), Object.values(packages).sort())
})

test('generated artifacts register separate school identities without touching original module names', async () => {
  for (const [kind, name] of Object.entries(packages)) {
    const source = await readFile(new URL(`../plugins/ecnu-ui-${kind}/lib/client.js`, import.meta.url), 'utf8')
    const registrations = []
    runInNewContext(source, { window: { __ModuleLoader__: { load: row => registrations.push(row) } } })
    assert.equal(registrations.length, 1)
    assert.equal(registrations[0].id, name)
    assert.equal(typeof registrations[0].factory, 'function')
    // The factory, including styles, stays lazy until ModuleLoader materializes it.
    assert.ok(!source.includes('C:\\') && !source.includes('C:/'))
  }
})

test('independently built layout and workspace CSS do not share generated class names', async () => {
  const classes = []
  for (const kind of Object.keys(packages)) {
    const source = await readFile(new URL(`../plugins/ecnu-ui-${kind}/lib/client.js`, import.meta.url), 'utf8')
    const styles = []
    let factory
    runInNewContext(source, {
      window: { __ModuleLoader__: { load: row => { factory = row.factory } } },
      document: { createElement: () => ({ setAttribute() {} }), head: { append: style => styles.push(style.textContent) } },
    })
    // Only inspect emitted styles; production module and renderer loading are
    // covered by the headless fixture. Stop at the first platform import.
    const stop = new Error('stop after style injection')
    assert.throws(() => factory(() => { throw stop }), error => error === stop)
    assert.equal(styles.length, 1)
    const names = new Set([...styles[0].matchAll(/\.([A-Za-z_][\w-]*)/g)].map(m => m[1]))
    assert.ok(names.size > 0)
    classes.push(names)
  }
  assert.deepEqual([...classes[0]].filter(name => classes[1].has(name)), [], 'CSS Modules from different bundles must not overwrite each other')
})
