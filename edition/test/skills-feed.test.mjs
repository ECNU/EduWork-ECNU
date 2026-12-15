import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { checkSuccessor, checkChannels, descriptors, readChannel, verifySkills } from '../release/verify-skills-feed.mjs'
import { preparePlan } from '../release/prepare-content-plan.mjs'
import { schoolSkills, snapshotFiles } from '../release/skills-files.mjs'

const core = process.env.EDUWORK_CORE_ROOT
const load = path => import(pathToFileURL(join(core, path)))
const { digest } = await load('dsh-host/content-update-protocol.mjs')
const { ContentUpdates } = await load('dsh-host/content-updates.mjs')
const { publisherBootstrap, preparePublisherContent, readPublisherBootstrap } = await load('dsh-host/publisher-bootstrap.mjs')
const { createContentUpdate } = await load('scripts/create-content-update.mjs')
const { loadUserConfig } = await load('dsh-host/user-config.mjs')
const write = async (path, value) => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value))
}
const read = async path => JSON.parse(await readFile(path, 'utf8'))
const version = '0.4.16-dev.20261215.1'
const requires = { minClient: version, capabilities: [] }
const calendar = { schemaVersion: 2, academicYear: 'test-year', revision: 1,
  terms: [{ id: 'spring', name: 'Spring', firstDay: '2027-03-01', lastDay: '2027-03-07',
    phases: [{ kind: 'teaching', name: 'Teaching', firstDay: '2027-03-01', lastDay: '2027-03-07' }] }] }

async function fixture(t) {
  const temp = await mkdtemp(join(tmpdir(), 'ecnu-feed-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const root = join(temp, 'app'), product = join(root, 'resources/product')
  const desktop = join(product, 'resources/desktop'), seed = join(desktop, 'eduwork.jsonc')
  const identity = { distribution: 'eduwork-chatecnu', version, dshVersion: '0.2.2-rc.3' }
  await write(join(product, 'assembly.json'), identity)
  await write(seed, { schemaVersion: 1, organizations: [] })
  await write(join(product, 'resources/calendar/guide.md'), 'School guide')
  const files = []
  for (const [name, body] of [['calendar-management/SKILL.md', '---\nname: calendar-management\n---\n[guide](<../../resources/calendar/guide.md>)'],
    ['knowledge-studio/SKILL.md', '---\nname: knowledge-studio\n---\nStudy'], ['shared/help.md', 'help']]) {
    const path = 'resources/product/skills/' + name
    await write(join(root, path), body)
    files.push({ path, sha256: digest(body) })
  }
  await write(join(root, 'RELEASE-MANIFEST.json'), { files })
  const snapshot = join(temp, 'snapshot')
  await write(join(temp, 'requires.json'), requires)
  execFileSync(process.execPath, [fileURLToPath(new URL('../release/prepare-skills-snapshot.mjs', import.meta.url)),
    '--app', root, '--core', core, '--revision', '1', '--output', snapshot, '--requires', join(temp, 'requires.json')])

  const keys = generateKeyPairSync('ed25519')
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' })
  const keyFile = join(temp, 'test.pem')
  await write(keyFile, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }))
  const sources = await descriptors()
  // Keep production descriptors immutable. Only test keys and example URLs enter the fake network.
  for (const source of sources) {
    const { file, platform, current, previous } = source
    await write(join(desktop, file), current)
    const boot = await readPublisherBootstrap({ ownership: 'publisher', product, platform })
    assert.equal(boot.contentUpdates.skills, true)
    assert.equal(boot.contentUpdates.publicKey, previous.contentUpdates.publicKey)
    assert.ok(boot.configurationOnlySources.includes(previous.contentUpdates.baseURL))
    const baseURL = 'https://example.test/' + platform
    for (const descriptor of [current, previous]) {
      descriptor.contentUpdates = { ...descriptor.contentUpdates, publicKey, baseURL: baseURL + (descriptor === current ? '/new' : '/old') }
    }
    current.migrateFrom = current.configurationOnlySources = [previous.contentUpdates.baseURL]
  }
  const network = new Map()
  const fetchImpl = async url => new Response(network.get(url) ?? '', { status: network.has(url) ? 200 : 404 })
  const offer = async (dir, descriptor) => {
    const config = join(dir, 'bootstrap.json'), output = join(dir, 'fixture')
    if (descriptor) await write(config, { schemaVersion: 1, contentUpdates: descriptor.contentUpdates })
    const manifest = await createContentUpdate({ config, planFile: join(dir, 'plan.json'), keyFile, output })
    const { baseURL } = (await read(config)).contentUpdates
    const latest = manifest.channel + '/latest.json'
    network.set(baseURL + '/' + latest, await readFile(join(output, latest)))
    network.set(manifest.bundle.url, await readFile(join(output, 'bundles', manifest.bundle.url.split('/').at(-1))))
    return manifest
  }
  const inputs = { core, identity, fetchImpl, seed, product }
  async function stage(source, channel, revision = channel === 'stable' ? 11 : 12) {
    const dir = join(temp, source.directory, channel)
    const value = revision === 11 ? 2 : 3
    await write(join(dir, 'configuration.json'), { organizations: [{ id: 'example', title: 'School' }], features: { maxConcurrentRequests: value } })
    await write(join(dir, 'calendar.json'), calendar)
    await write(join(dir, 'plan.json'), { channel, revision: 16, requires: { ...requires, platforms: [source.platform] },
      configuration: { revision, path: 'configuration.json', academicCalendars: ['calendar.json'] } })
    await offer(dir, source.previous)
    const output = join(dir, 'initial')
    await preparePlan({ ...inputs, source, channel, output, revision: channel === 'stable' ? 17 : 18, snapshot, migration: true })
    await offer(output)
    return { dir, output }
  }
  return { root, desktop, inputs, sources, stage, offer, network, snapshot, files: await schoolSkills(product) }
}

test('verify both platforms and channels, including trust, calendars and configuration parity', async t => {
  const f = await fixture(t)
  for (const source of f.sources) for (const channel of ['stable', 'development']) await f.stage(source, channel)
  const check = () => checkChannels({ ...f.inputs, sources: f.sources, files: f.files, migration: true })
  const rows = await check()
  assert.equal(rows.length, 4)
  assert.ok(rows.every(row => row.components.configuration === (row.channel === 'stable' ? 11 : 12) && row.components.skills === 1))
  const key = f.sources[1].current.contentUpdates.baseURL + '/development/latest.json'
  const value = f.network.get(key)
  f.network.delete(key)
  await assert.rejects(check(), /macos\/development: .*404/)
  f.network.set(key, f.network.get(key.replace('development', 'stable')))
  await assert.rejects(check(), /发行身份/)
  const bad = JSON.parse(value)
  bad.signature = Buffer.alloc(64).toString('base64url')
  f.network.set(key, JSON.stringify(bad))
  await assert.rejects(check(), /签名/)
})

test('reject missing, substituted, undeclared or mismatched Skills and stale calendar links', async t => {
  const f = await fixture(t)
  const entries = (await read(join(f.snapshot, 'skills.json'))).entries
  const files = await snapshotFiles(join(f.snapshot, 'skills'))
  const check = (list, exact = true) => verifySkills(f.files, { entries, files: list }, exact)
  check(files)
  assert.throws(() => check(files.slice(1)), /count/)
  assert.throws(() => check([...files, { path: 'extra.md', data: 'QQ==' }]), /count/)
  const substitute = (name, value) => files.map(row => row.path === name ? { ...row, data: Buffer.from(value).toString('base64') } : row)
  assert.throws(() => check(substitute('shared/help.md', 'wrong')), /Different/)
  assert.throws(() => check(substitute('ecnu-music/SKILL.md', '---\nname: incorrect\n---'), false), /metadata/)
  assert.throws(() => check(substitute('calendar-management/SKILL.md', '---\nname: calendar-management\n---\n../../resources/calendar/guide.md'), false), /Calendar/)
  assert.throws(() => check([...files, { path: 'extra/SKILL.md', data: 'QQ==' }], false), /Undeclared/)
})

test('migrate the old default, fail closed on missing feed, restart offline, and retain configuration and user choices', async t => {
  const f = await fixture(t)
  const source = f.sources[0], channel = 'development', { root, desktop, inputs } = f
  await f.stage(source, 'stable')
  const { dir } = await f.stage(source, channel)
  const options = { root, product: inputs.product, configPath: join(root, 'config/eduwork.jsonc'), dataRoot: join(root, 'data'),
    identity: inputs.identity, distribution: inputs.identity.distribution, version, ownership: 'publisher', policy: channel }
  const open = async (fetchImpl = inputs.fetchImpl) => {
    const bootstrap = await publisherBootstrap(options)
    const manager = await new ContentUpdates({ ...options, fetchImpl }).init()
    manager.environment.platform = source.platform
    const active = await preparePublisherContent(manager, bootstrap)
    await manager.ready()
    return { manager, active }
  }
  const offline = async () => new Response('', { status: 503 })
  // Use this platform's fixture even when the test runner itself is macOS.
  const select = async descriptor => {
    for (const { file } of f.sources) await write(join(desktop, file), descriptor)
  }
  await select(source.previous)
  assert.equal((await open()).active.configurationRevision, 12)
  const previous = loadUserConfig(options.configPath)
  assert.equal(previous.contentUpdates.skills, false)
  await select(source.current)
  await assert.rejects(open(offline), { code: 'EDUWORK_BOOTSTRAP_REQUIRED' })
  const { active } = await open()
  assert.equal(active.skillsRevision, 1)
  assert.equal(await readFile(join(active.skillRoot, 'shared/help.md'), 'utf8'), 'help')
  assert.equal(loadUserConfig(options.configPath).features.maxConcurrentRequests, 3)
  assert.equal((await open(offline)).active.skillsRevision, 1)
  const newConfig = { schemaVersion: 1, contentUpdates: { ...source.current.contentUpdates, skills: false },
    organizations: [{id: 'example', title: 'Personal'}], features: { maxConcurrentRequests: 3 } }
  await write(options.configPath, newConfig)
  const disabled = await open()
  assert.equal(disabled.active.skillRoot, undefined)
  const configurationPlan = join(dir, 'next.json'), output = join(dir, 'second')
  await write(join(dir, 'next-configuration.json'), { organizations: [{id:'example', title:'School'}], features:{ maxConcurrentRequests:4 } })
  await write(configurationPlan, { channel, revision: 19, requires, configuration: { revision: 13, path: 'next-configuration.json' } })
  const args = { ...inputs, source, channel, output, revision: 19, configurationPlan }
  await assert.rejects(preparePlan({ ...args, channel: 'stable' }), /404|selected channel/)
  await preparePlan(args)
  await f.offer(output)
  const { manifest, bundle } = await readChannel({ ...inputs, descriptor: source.current, platform: source.platform, channel })
  assert.deepEqual(manifest.components, { configuration: 13, skills: 1 })
  assert.deepEqual(manifest.academicCalendars, [calendar])
  verifySkills(f.files, bundle.skills, true)
  assert.equal((await disabled.manager.check()).state, 'available')
  assert.equal((await disabled.manager.download()).state, 'ready')
  const next = await open(offline)
  assert.equal(next.active.configurationRevision, 13)
  assert.equal(next.active.skillRoot, undefined)
  const local = loadUserConfig(options.configPath)
  assert.equal(local.contentUpdates.skills, false)
  assert.equal(local.organizations[0].title, 'Personal')
  assert.equal(local.features.maxConcurrentRequests, 4)
})

test('a targeted update preserves published files and cannot reuse a revision or initialize twice', async t => {
  const f = await fixture(t)
  const source = f.sources[0], channel = 'development'
  await f.stage(source, 'stable')
  const { dir } = await f.stage(source, channel)
  const snapshot = f.snapshot, output = join(dir, 'updated')
  const args = { ...f.inputs, source, channel, snapshot, output, revision: 19 }
  await assert.rejects(preparePlan({ ...args, migration: true }), /unpublished/)
  await assert.rejects(preparePlan(args), /Skills revision/)
  const plan = await read(join(snapshot, 'skills.json'))
  await write(join(snapshot, 'skills.json'), { ...plan, revision: 2 })
  await write(join(snapshot, 'skills/shared/help.md'), 'unexpected local copy')
  await write(join(snapshot, 'skills/knowledge-studio/SKILL.md'), '---\nname: knowledge-studio\n---\nUpdated')
  await assert.rejects(preparePlan(args), /Select the Skill/)
  await preparePlan({ ...args, replace: ['knowledge-studio'] })
  await f.offer(output)
  const { manifest, bundle } = await readChannel({ ...f.inputs, descriptor: source.current, platform: source.platform, channel })
  assert.deepEqual(manifest.components, { configuration: 12, skills: 2 })
  assert.deepEqual(manifest.academicCalendars, [calendar])
  const text = path => Buffer.from(bundle.skills.files.find(row => row.path === path).data, 'base64').toString()
  assert.equal(text('shared/help.md'), 'help')
  assert.match(text('knowledge-studio/SKILL.md'), /Updated$/)
})

test('promote a targeted development update without accepting a different snapshot at the same revision', async t => {
  const f = await fixture(t)
  const source = f.sources[0]
  const { dir } = await f.stage(source, 'stable', 12)
  await f.stage(source, 'development')
  const path = join(f.snapshot, 'skills/knowledge-studio/SKILL.md')
  const plan = join(f.snapshot, 'skills.json')
  await write(plan, { ...await read(plan), revision: 2 })
  const updated = '---\nname: knowledge-studio\n---\nUpdated'
  await write(path, updated)
  const args = { ...f.inputs, source, snapshot: f.snapshot, replace: ['knowledge-studio'] }
  const preview = join(dir, 'preview'), output = join(dir, 'promoted')
  await preparePlan({ ...args, channel: 'development', revision: 19, output: preview })
  await f.offer(preview)
  const promote = () => preparePlan({ ...args, channel: 'stable', revision: 20, output })
  await write(path, updated + ' changed')
  await assert.rejects(promote(), /Conflicting revision: skills/)
  await write(path, updated)
  await promote()
  await f.offer(output)
  const channels = await Promise.all(['development', 'stable'].map(channel =>
    readChannel({ ...f.inputs, descriptor: source.current, platform: source.platform, channel })))
  assert.deepEqual(channels[1].bundle, channels[0].bundle)
  assert.deepEqual(channels[1].manifest.components, { configuration: 12, skills: 2 })
  assert.equal(channels[0].manifest.bundle.sha256, channels[1].manifest.bundle.sha256)
})

test('prevent cross-channel component rollback and conflicting calendar or same-revision snapshots', () => {
  const first = { manifest: { revision: 20, components: { configuration: 12, skills: 2 }, academicCalendars: [calendar] },
    bundle: { configuration: { features: { visionFallback: true } }, skills: { entries: [], files: [] } } }
  const next = structuredClone(first)
  next.manifest.revision++
  next.manifest.components.skills--
  assert.throws(() => checkSuccessor(first, next), /rollback/)
  next.manifest.components.skills++
  next.bundle.configuration.features.visionFallback = false
  assert.throws(() => checkSuccessor(first, next), /Conflicting/)
  next.manifest.components.configuration++
  next.manifest.academicCalendars = []
  assert.throws(() => checkSuccessor(first, next), /calendar/)
  next.manifest.academicCalendars = [{ ...calendar, terms: [] }]
  assert.throws(() => checkSuccessor(first, next), /calendar/)
  next.manifest.academicCalendars = [{ ...calendar, revision: 2 }]
  checkSuccessor(first, next)
})

test('fresh offline import, rollback of a failed update and protection of edited bundled Skills', async t => {
  const f = await fixture(t)
  const source = f.sources[0], channel = 'development'
  await f.stage(source, 'stable')
  const { output, dir } = await f.stage(source, channel)
  const { root, desktop, inputs } = f
  const options = { root, product: inputs.product, configPath: join(root, 'config/eduwork.jsonc'), dataRoot: join(root, 'data'),
    identity: inputs.identity, distribution: inputs.identity.distribution, version, ownership: 'publisher', policy: channel }
  for (const { file } of f.sources) await write(join(desktop, file), source.current)
  const bootstrap = await publisherBootstrap(options)
  const open = async () => {
    const manager = await new ContentUpdates({ ...options, fetchImpl: inputs.fetchImpl }).init()
    manager.environment.platform = source.platform
    return manager
  }
  const manager = await open()
  await manager.importOffline(await readFile(join(output, 'fixture/content-18-offline.json')))
  const active = await preparePublisherContent(manager, bootstrap)
  assert.equal(active.skillsRevision, 1)
  await manager.ready()
  const config = join(dir, 'next.json'), updated = join(dir, 'new')
  await write(join(dir, 'changed.json'), { organizations: [{ id: 'school' }] })
  await write(config, { channel, revision: 19, requires, configuration: { revision: 13, path: 'changed.json' } })
  await preparePlan({ ...inputs, source, channel, output: updated, revision: 19, configurationPlan: config })
  await f.offer(updated)
  await manager.check()
  assert.equal((await manager.download()).state, 'ready')
  const trial = await open()
  assert.equal((await trial.prepare()).configurationRevision, 13)
  assert.equal(await trial.rollback(new Error('synthetic startup failure')), true)
  const previous = await (await open()).prepare()
  assert.equal(previous.configurationRevision, 12)
  assert.equal(previous.skillsRevision, 1)
  await write(join(inputs.product, 'skills/shared/help.md'), 'user edit')
  await assert.rejects(manager.unchangedBundledSkills(), /内置 Skills 存在本地修改/)
})
