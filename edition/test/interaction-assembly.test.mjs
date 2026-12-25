import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const core = process.env.EDUWORK_CORE_ROOT, runtime = process.env.EDUWORK_TEST_RUNTIME
const json = async path => JSON.parse(await readFile(path, 'utf8'))
const edition = await json(new URL('../distribution.json', import.meta.url))

test('school automatic review adds a mode without selecting it or widening existing modes', { skip: !core }, async () => {
  const { loadUserConfig } = await import(pathToFileURL(join(core, 'dsh-host/user-config.mjs')))
  const { mergeConfigurationDefaults } = await import(pathToFileURL(join(core, 'dsh-host/configuration-documentation.mjs')))
  const seed = loadUserConfig(fileURLToPath(new URL('../desktop/eduwork.jsonc', import.meta.url))).pluginConfig
  const auto = edition.patches.find(row => row.id === 'auto-approval').config
  const permissions = edition.patches.find(row => row.id === 'permission').config
  assert.deepEqual({ ...seed['auto-approval'] }, auto)
  assert.deepEqual(JSON.parse(JSON.stringify(seed.permission)), permissions)
  assert.equal(Object.hasOwn(permissions, 'defaultPreset'), false)
  assert.equal(auto.enabled, true)
  assert.equal(auto.authMode, 'oidc')
  assert.equal(auto.oidcProfileId, 'ecnu')
  assert.equal(auto.model, 'ecnu-decision')
  assert.equal(permissions.presets[auto.preset].sandbox, 'workspace-write')
  assert.equal(permissions.presets[auto.preset].approval, 'ask')
  assert.deepEqual(permissions.presets['read-only'], { sandbox: 'read-only', approval: 'ask' })
  assert.deepEqual(permissions.presets['workspace-write'], { sandbox: 'workspace-write', approval: 'ask' })
  assert.deepEqual(permissions.presets['danger-full-access'], { sandbox: 'danger-full-access', approval: 'never' })
  const prior = { plugins: { 'auto-approval': { enabled: false }, permission: { defaultPreset: 'read-only', presets: { custom: { sandbox: 'read-only', approval: 'ask' } } } } }
  const upgraded = mergeConfigurationDefaults({ plugins: { 'auto-approval': auto, permission: permissions } }, prior)
  assert.equal(upgraded.plugins['auto-approval'].enabled, false)
  assert.equal(upgraded.plugins.permission.defaultPreset, 'read-only')
  assert.deepEqual(upgraded.plugins.permission.presets.custom, prior.plugins.permission.presets.custom)
})

test('actual assembled interaction bundles are enabled, retain their dependencies, and allow opt-out', { skip: !core || !runtime }, async () => {
  const require = createRequire(join(resolve(runtime), 'package.json'))
  const boot = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-app-boot')))
  const { loadDistributionBundleLayers } = await import(pathToFileURL(join(core, 'scripts/distribution-config-patches.mjs')))
  const product = dirname(resolve(runtime)), identity = await json(join(product, 'assembly.json'))
  const layers = await loadDistributionBundleLayers(runtime, identity.bundles, boot)
  const composition = await json(join(product, 'composition.json'))
  const policy = await json(join(runtime, 'node_modules/@deepseek-ai/dsh-desktop-host/lib/distribution-policy.patch.json'))
  const flatten = rows => rows.flatMap(row => row.group ? flatten(row.config).map(child => ({ ...child, disabled: row.disabled || child.disabled })) : [row])
  const rows = flatten(boot.composeEntries([...layers, composition, policy]))
  const guide = rows.find(row => row.id === 'eduwork-user-guide')
  assert.ok(guide && !guide.disabled)
  const { tourSettings } = await import(pathToFileURL(join(runtime, 'node_modules/@eduwork/dsh-user-guide/lib/serve.js')))
  const tour = tourSettings(guide.config)
  assert.equal(tour.releaseNotesPage, 'https://developer.ecnu.edu.cn/eduwork/releases.html')
  assert.equal(tour.highlights?.releaseNotesUrl, undefined, 'A static tour link would override the running version')
  for (const name of ['@eduwork/dsh-message-edit', '@eduwork/dsh-auto-approval']) {
    assert.ok(identity.bundles.includes(name))
    assert.ok(!identity.disabledByDefaultBundles.includes(name))
    const entry = rows.find(row => row.name === name)
    assert.ok(entry, name)
    assert.notEqual(entry.disabled, true, name)
    const optedOut = flatten(boot.composeEntries([...layers, composition, [{ id: entry.id, disabled: true }], policy]))
    assert.equal(optedOut.find(row => row.id === entry.id).disabled, true)
  }
  const auto = rows.find(row => row.id === 'auto-approval')
  assert.equal(auto.config.enabled, true)
  assert.equal(auto.config.authMode, 'oidc')
  assert.equal(rows.find(row => row.id === 'permission').config.presets[auto.config.preset].approval, 'ask')
  const nested = createRequire(require.resolve('@eduwork/dsh-auto-approval'))
  assert.equal((await json(nested.resolve('@eduwork/dsh-decision/package.json'))).version, '0.1.4')
  assert.equal((await json(require.resolve('@eduwork/dsh-decision/package.json'))).version, '0.1.4')
})

test('fresh desktop configuration can start a profile with school approval settings', { skip: !core || !runtime }, async t => {
  const { prepareProductProfile } = await import(pathToFileURL(join(core, 'dsh-host/product-profile.mjs')))
  const { configurationDocumentationOptions } = await import(pathToFileURL(join(core, 'dsh-host/configuration-documentation.mjs')))
  const product = dirname(resolve(runtime)), home = await mkdtemp(join(tmpdir(), 'ecnu-interaction-profile-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const docs = await configurationDocumentationOptions(product)
  assert.equal(docs.defaults.plugins['auto-approval'].oidcProfileId, 'ecnu')
  assert.equal(docs.defaults.plugins.permission.presets['auto-approval'].sandbox, 'workspace-write')
  const prepared = await prepareProductProfile({ product, home, shell: 'electron', userConfig: fileURLToPath(new URL('../desktop/eduwork.jsonc', import.meta.url)) })
  const generated = await json(join(prepared.profile, 'node_modules/@eduwork/generated-profile/cordis.patch.yml'))
  assert.equal(generated.find(row => row.id === 'auto-approval').config.oidcProfileId, 'ecnu')
  assert.equal(generated.find(row => row.id === 'permission').config.presets['auto-approval'].approval, 'ask')
})
