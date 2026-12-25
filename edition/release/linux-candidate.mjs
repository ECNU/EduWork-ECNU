// Run the pinned public stages with a school-specific *expected* first-run profile.
// The empty organization list in the public seed must be replaced by the signed
// directory on first boot. No organization data is included in the AppImage.
import assert from 'node:assert/strict'
import { cp, mkdir, readFile, readdir, symlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { linuxFeeds, linuxSource } from './linux-feeds.mjs'
import { buildLinuxShell } from './linux-shell.mjs'

const editionRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const [core, work, mode] = process.argv.slice(2)
assert(['assemble', 'qualify'].includes(mode))
assert(core && work && process.platform === 'linux' && process.arch === 'x64')
const coreRoot = resolve(core), root = resolve(work)
const load = path => import(pathToFileURL(join(coreRoot, path + '.mjs')))
const lib = name => load('scripts/lib/' + name)
const { Workspace, runPipeline, stage } = await lib('stage-runner')
const { desktopSourceIdentity } = await lib('build-source')
const { pinnedSourceStages } = await lib('pinned-source-stages')
const { linuxStages } = await lib('linux-stages')
const { readJSON, writeJSON, setCacheRoot } = await lib('build-util')
const { assertPinnedNodeVersion } = await lib('node-runtime-contract')
const { acceptLinuxAppImage } = await load('scripts/accept-linux-appimage')
const { explicitConfigurationDefaults } = await load('dsh-host/configuration-documentation')
const { assembleLinux } = await load('dsh-electron/scripts/assemble-linux')
const { writeBundledSkillsManifest } = await load('scripts/write-bundled-skills-manifest')
const { packageLinuxAppImage } = await load('scripts/package-linux-appimage')
const { parse } = await import(pathToFileURL(join(coreRoot, 'dsh-host/vendor/jsonc-parser/parser.js')))
assertPinnedNodeVersion()
const { version: base, distributionConfig } = await readJSON(join(editionRoot, 'core.lock.json'))
const version = process.argv[5] ?? base
const { desktopVersion } = await load('scripts/desktop-build-plan')
const { channel } = desktopVersion(version)
assert.equal(version.split('-')[0], base)
if (version !== base) assert.match(version, /-dev\.\d{8}\.[1-9]\d*$/)
const sourceIdentity = await desktopSourceIdentity({ coreRoot, editionRoot })
const cacheRoot = join(dirname(root), 'linux-cache')
setCacheRoot(cacheRoot)
const parameters = { coreRoot, editionRoot, version, distributionConfig, edition: 'EduWork-ECNU', sourceIdentity, cacheRoot }
const receiptBase = { schemaVersion: 1, kind: 'eduwork-linux-release', version, edition: parameters.edition,
  shell: 'electron', validationProfile: 'appimage-assembly-v1', sourceSnapshotVerified: true, recipe: 'pinned-source',
  sourceIdentity, coreCommit: sourceIdentity.core.commit, editionCommit: sourceIdentity.edition.commit }
const linux = linuxStages({ coreRoot, receiptBase })
assert.equal(linux.filter(s => s.name === 'accept').length, 1)

async function packageSchool(workspace) {
  const at = name => workspace.resolvePath(name)
  const candidate = at('desktop/candidate')
  const { node } = await readJSON(at('inputs/inputs.json'))
  await assembleLinux({ output: candidate, version, node, product: at('product'),
    electronRuntime: at('electron/runtime'), shellBuild: at('shell') })
  // Linux desktopPaths reads this file from the immutable program root.
  // Hash the final bundled files before creating the read-only image.
  await writeBundledSkillsManifest({ root: candidate, product: join(candidate, 'resources/product'),
    output: join(candidate, 'RELEASE-MANIFEST.json') })
  const output = at(`desktop/${parameters.edition}-${version}-linux-x86_64.AppImage`)
  await writeJSON(at('desktop/package.json'), await packageLinuxAppImage({
    candidate, output, cacheRoot, stagingRoot: at('appimage-staging') }))
}

async function acceptSchool(workspace) {
  const candidate = workspace.resolvePath('desktop/candidate/resources')
  const product = join(candidate, 'product')
  const desktop = await readJSON(join(candidate, 'app/eduwork.desktop.json'))
  assert.equal(desktop.configurationOwnership, 'publisher')
  assert.equal(desktop.updates.provider, 'disabled')
  assert.equal(desktop.updates.defaultPolicy, channel)
  const packaged = await readJSON(workspace.resolvePath('desktop/package.json'))
  const { configuration, descriptor, results } = await linuxFeeds({ core: coreRoot, product, selectedChannel: channel })
  const expected = workspace.resolvePath('expected-product')
  const resources = join(expected, 'resources/desktop')
  await mkdir(resources, { recursive: true })
  // The smoke test must load the candidate's own Host, dependencies and examples.
  for (const name of ['d', 'assembly.json', 'composition.json', 'resources/desktop/examples'])
    await symlink(join(product, name), join(expected, name))
  const errors = []
  const seed = parse(await readFile(join(product, 'resources/desktop/eduwork.jsonc'), 'utf8'), errors)
  assert.equal(errors.length, 0)
  assert.deepEqual(seed.organizations, [])
  // publisherBootstrap replaces seed.updates with the trusted platform descriptor.
  // The default channel is asserted on the packaged desktop above.
  const template = { ...seed, ...configuration, updates: descriptor.updates,
    organizations: explicitConfigurationDefaults(configuration).organizations,
    features: { ...seed.features, ...configuration.features }, contentUpdates: descriptor.contentUpdates }
  assert.ok(template.organizations.length && template.organizations.every(org => org.allowInsecureDevelopment === false))
  await writeJSON(join(resources, 'eduwork.jsonc'), template)
  const output = workspace.resolvePath('acceptance')
  const userRoot = join(output, 'normal/config/eduwork-chatecnu-electron')
  const profile = join(userRoot, 'config/eduwork.jsonc')
  try {
    await acceptLinuxAppImage({ appimage: packaged.output, product: expected, output, coreRoot, sourceIdentity })
  } catch (error) {
    // Report only check names, locations and mismatched template sections.
    // Never upload profile files, private desktop logs or assertion values.
    const session = await readJSON(join(output, 'session-result.json')).catch(() => null)
    const log = await readFile(join(output, 'environment.log'), 'utf8').catch(() => '')
    const smoke = await readFile(join(output, 'desktop-smoke.log'), 'utf8').catch(() => '')
    const actual = await readFile(profile, 'utf8').then(text => parse(text)).catch(() => null)
    const { assertInitializedConfiguration } = await load('scripts/accept-linux-appimage')
    const different = actual && Object.keys(template).filter(key => {
      try {
        assertInitializedConfiguration(JSON.stringify(actual), JSON.stringify({ schemaVersion: 1, [key]: template[key] }))
        return false
      } catch { return true }
    })
    console.error('School startup', { passed: Object.keys(session?.checks ?? {}), different,
      examples: await readdir(join(userRoot, 'config/examples')).then(files => files.length).catch(() => null),
      locations: [...new Set((log + smoke).match(/(?:accept-linux-appimage|desktop-smoke(?:-config)?)\.mjs:\d+:\d+/g))],
      errors: [...new Set((log + smoke).match(/\b(?:E[A-Z_]{3,24}|TimeoutError|AssertionError|TypeError)\b/g))] })
    throw error
  }
  // Check what the running desktop actually activated, not just the feed responses.
  const actual = parse(await readFile(profile, 'utf8'), errors)
  assert.equal(errors.length, 0)
  assert.ok(actual.organizations.length > 0 && actual.contentUpdates.skills && actual.contentUpdates.configuration)
  const cache = join(userRoot, 'data/content-updates')
  const scopes = (await readdir(cache)).filter(name => /^[a-f0-9]{64}$/.test(name))
  const journals = await Promise.all(scopes.map(name => readJSON(join(cache, name, 'state.json'))))
  for (const item of results.filter(r => r.channel === channel)) {
    assert.ok(journals.some(j => j.active[item.component] === item.revision + '-' + item.sha256),
      'First boot did not activate the signed ' + item.component + ' revision')
  }
  await mkdir(workspace.resolvePath('evidence-public'), { recursive: true })
  await cp(join(output, 'result.json'), workspace.resolvePath('evidence-public/linux-appimage-acceptance.json'))
  await writeJSON(workspace.resolvePath('evidence-public/school.json'), { version, sourceIdentity, results, firstRun: true })
}
const sourceStages = directory => pinnedSourceStages({ coreRoot: directory, editionRoot, version })
const sources = sourceStages(coreRoot).map(s => s.name !== 'shell' ? s : stage({ ...s.definition,
  clean: ['shell', 'linux-shell-source'],
  run: workspace => buildLinuxShell(workspace, coreRoot, scratch =>
    sourceStages(scratch).find(entry => entry.name === 'shell').run(workspace)) }))
const stages = [...sources, ...linux.filter(s =>
  mode === 'qualify' || ['desktop', 'native-inputs'].includes(s.name)).map(s => {
  if (s.name === 'desktop') return stage({ ...s.definition, run: packageSchool })
  if (s.name === 'accept') return stage({ ...s.definition, outputs: [...s.outputs, 'evidence-public/school.json'],
    clean: ['acceptance', 'expected-product'], run: acceptSchool })
  return s
})]
const workspace = new Workspace({ root, parameters, stages, platform: 'linux-x64' })
await workspace.enter()
await runPipeline(workspace, { jobs: 3 })
await linuxSource(coreRoot, workspace.resolvePath('desktop/candidate/resources/product'))
if (mode === 'qualify') {
  assert.equal((await readJSON(join(root, 'publish/release-receipt.json'))).passed, true)
  await cp(join(root, 'evidence-public/school.json'), join(root, 'publish/school.json'))
}
