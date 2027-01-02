// Exercise the pinned bootstrap with each real school descriptor. The feeds
// are in-memory probes; signed activation and rollback live in the core suite.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const core = process.env.EDUWORK_CORE_ROOT
const { publisherBootstrap, preparePublisherContent } =
  await import(pathToFileURL(join(core, 'dsh-host/publisher-bootstrap.mjs')))
const version = '0.5.2'
async function profile(t, suffix, overrides = {}) {
  const root = await mkdtemp(join(tmpdir(), 'ecnu-upgrade-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const product = join(root, 'product'), logs = join(root, 'logs'), desktop = join(product, 'resources/desktop')
  await mkdir(desktop, { recursive: true })
  await mkdir(logs)
  const bytes = await readFile(new URL('../desktop-split/publisher-bootstrap' + suffix + '.json', import.meta.url))
  await writeFile(join(desktop, 'publisher-bootstrap.json'), bytes)
  const configPath = join(root, 'config/eduwork.jsonc')
  await mkdir(join(root, 'config'))
  await writeFile(configPath, JSON.stringify({ schemaVersion: 1, organizations: [{ id: 'example' }],
    contentUpdates: { ...JSON.parse(bytes).contentUpdates, ...overrides } }))
  return async (productVersion, options = {}, contentRetry) => {
    await writeFile(join(logs, 'desktop-start.json'), JSON.stringify({ shell: 'electron', productVersion, contentRetry }))
    return publisherBootstrap({ product, logs, configPath, dataRoot: join(root, 'data'), version,
      distribution: 'eduwork-chatecnu', ownership: 'publisher', ...options })
  }
}

async function exercise(bootstrap, expected, { pending, offline = [] } = {}) {
  const calls = []
  function feed(name) {
    return {
      state: { pending: name === pending },
      snapshot: () => ({ enabled: bootstrap.source[name] }),
      async check({ onUnavailable }) {
        calls.push(name + ':check')
        if (!offline.includes(name)) return { state: 'available' }
        onUnavailable()
        return { state: 'unavailable' }
      },
      async download() { calls.push(name + ':download') },
      async prepare() { calls.push(name + ':prepare'); return {} },
    }
  }
  const manager = { policy: 'stable', configurationFeed: feed('configuration'), skillsFeed: feed('skills'),
    prepareSkills: () => manager.skillsFeed.prepare() }
  await preparePublisherContent(manager, bootstrap)
  assert.deepEqual(calls.slice(-2), ['configuration:prepare', 'skills:prepare'])
  assert.deepEqual(calls.slice(0, -2).sort(), expected.flatMap(name =>
    offline.includes(name) ? [name + ':check'] : [name + ':check', name + ':download']).sort())
}

for (const suffix of ['', '.darwin', '.linux']) {
  test('single upgrade refresh and scoped retry with school feeds ' + (suffix || 'windows'), async t => {
    const start = await profile(t, suffix)
    const both = ['configuration', 'skills']
    await exercise(await start('0.4.16'), both)
    await exercise(await start('0.5.0'), both)
    await exercise(await start('0.5.1'), both)
    await exercise(await start('0.5.0'), ['skills'], { pending: 'configuration' })
    await exercise(await start('0.5.0'), ['configuration'], { pending: 'skills' })
    for (const offline of [['skills'], ['configuration'], both]) {
      const boot = await start('0.5.0')
      await exercise(boot, both, { offline })
      const retry = await start(version, {}, boot.contentRetry)
      await exercise(retry, offline, { offline })
      assert.equal(retry.contentRetry, undefined)
    }
    for (const prior of [version, '0.5.3']) await exercise(await start(prior), [])
    await exercise(await start('0.5.0', { migrateLegacy: false }), [])
    const custom = await profile(t, suffix, { skillsBaseURL: 'https://custom.example.test/skills' })
    await exercise(await custom('0.5.0'), [])
    const disabled = await profile(t, suffix, { skills: false, configuration: false })
    await exercise(await disabled('0.5.0'), [])
  })
}
