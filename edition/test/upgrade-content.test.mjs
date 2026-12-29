import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { prepareSchoolContent } from '../release/upgrade-content.mjs'
import { withSchoolContent } from '../release/school-shell.mjs'

const core = process.env.EDUWORK_CORE_ROOT
const { compareVersions: compare } = await import(pathToFileURL(join(core, 'dsh-host/content-update-protocol.mjs')))
const trusted = { publisher: 'school', publicKey: 'key', baseURL: 'config', skillsBaseURL: 'skills' }
const temp = async t => {
  const root = await mkdtemp(join(tmpdir(), 'ecnu-sync-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}
const feed = (offer = 'available') => ({
  calls: [], state: {}, view: {},
  snapshot() { return { enabled: true } },
  async check({ signal }) {
    this.calls.push('check')
    this.signal = signal
    return this.view = { state: offer, message: offer }
  },
  async download({ signal }) {
    assert.equal(signal, this.signal)
    this.calls.push('download')
    this.state.pending = 'signed'
    return this.view = { state: 'ready', message: 'pending' }
  },
})
async function fixture(t, previous = '0.4.16') {
  const logs = await temp(t)
  if (previous) await writeFile(join(logs, 'desktop-start.json'), JSON.stringify({ shell: 'electron', productVersion: previous }))
  const manager = { configurationFeed: feed(), skillsFeed: feed() }
  const publisher = { hasBaseline: true, source: { ...trusted } }
  const options = { cancelled: () => false }
  const context = { trusted, logs, version: '0.5.0', compare, check() {},
    async prepare(m, p, o) {
      assert.equal(m, manager)
      assert.equal(p, publisher)
      assert.equal(o, options)
      for (const f of [m.configurationFeed, m.skillsFeed]) {
        f.state.trial = f.state.pending
        f.view.state = 'current'
        if (f.preparedMessage) f.view.message = f.preparedMessage
      }
      return 'prepared'
    } }
  return { manager, publisher, context, options, run: () => prepareSchoolContent(manager, publisher, options, context) }
}

test('upgrade including portable health handoff stages both feeds before normal prepare', async t => {
  for (const previous of ['0.4.16', '0.5.0-dev.20261228.1', null]) {
    const { manager: m, context, run } = await fixture(t, previous)
    if (previous !== '0.5.0-dev.20261228.1') context.launch = { kind: 'electron-update-v1', version: '0.5.0' }
    assert.equal(await run(), 'prepared')
    assert.equal(m.configurationFeed.signal, m.skillsFeed.signal)
    for (const f of [m.configurationFeed, m.skillsFeed]) {
      assert.deepEqual(f.calls, ['check', 'download'])
      assert.equal(f.state.trial, 'signed')
      assert.equal(f.view.message, '')
    }
  }
})
test('leave ordinary restarts, first boot, downgrade, legacy import and custom sources alone', async t => {
  for (const prev of ['0.5.0', '0.5.1', 'invalid', null, ...Array(9).fill('0.4.16')].entries()) {
    const [i, version] = prev
    const { manager: m, publisher: p, context: c, run } = await fixture(t, version)
    if (i === 4) c.launch = { kind: 'legacy-wails-v1' }
    if (i === 5) c.customConfig = true
    if (i === 6) p.hasBaseline = false
    if (i === 7) p.requiresConfiguration = true
    if (i === 8) c.trusted = null
    if (i > 8) p.source[Object.keys(trusted)[i - 9]] = 'custom'
    assert.equal(await run(), 'prepared')
    assert.deepEqual([...m.configurationFeed.calls, ...m.skillsFeed.calls], [])
  }
})
test('keep a staged update and respect disabled or unavailable Skills', async t => {
  for (const state of ['blocked', 'pending', 'disabled', 'enrolling']) {
    const { manager: m, publisher, run } = await fixture(t)
    if (state === 'blocked') m.skillsBlocked = true
    if (state === 'pending') {
      m.skillsFeed.state.pending = 'existing'
      m.skillsFeed.preparedMessage = '缓存内容不可用，已恢复软件内置内容'
    }
    if (state === 'disabled') m.skillsFeed.snapshot = () => ({ enabled: false })
    if (state === 'enrolling') publisher.adoptingSkills = true
    assert.equal(await run(), 'prepared')
    assert.deepEqual(m.skillsFeed.calls, [])
    if (state === 'pending') {
      assert.equal(m.skillsFeed.state.trial, 'existing')
      assert.equal(m.skillsFeed.view.message, '')
    }
    assert.equal(m.configurationFeed.state.trial, 'signed')
  }
})
test('one network or compatibility failure does not discard the other feed', async t => {
  for (const state of ['error', 'requires_software', 'current']) {
    const { manager: m, run } = await fixture(t)
    m.configurationFeed = feed(state)
    assert.equal(await run(), 'prepared')
    assert.deepEqual(m.configurationFeed.calls, ['check'])
    assert.equal(m.configurationFeed.view.state, state)
    assert.equal(m.skillsFeed.state.trial, 'signed')
  }
})
test('replace superseded cache warnings but retain a conflict notice', async t => {
  const { manager: m, run } = await fixture(t)
  m.configurationFeed.preparedMessage = '已保留本地配置修改'
  m.skillsFeed.preparedMessage = '缓存内容不可用，已恢复软件内置内容'
  await run()
  assert.equal(m.configurationFeed.view.message, '已保留本地配置修改')
  assert.equal(m.skillsFeed.view.message, '')
})

test('cancellation prevents subsequent downloads and activation', async t => {
  const { manager: m, context, options, run } = await fixture(t)
  options.cancelled = () => m.skillsFeed.calls.length > 0
  context.check = () => { throw Error('cancelled') }
  await assert.rejects(run, /cancelled/)
  for (const f of [m.configurationFeed, m.skillsFeed]) assert.deepEqual(f.calls, ['check'])
})
test('all shell inputs contain exactly one school adapter before the Host is prepared', async () => {
  const src = await readFile(join(core, 'dsh-electron/src/product.mjs'), 'utf8')
  for (const platform of ['win32', 'darwin', 'linux']) {
    const output = withSchoolContent(src, platform)
    assert.equal(output.split('await prepareSchoolContent(').length, 2)
    assert.ok(output.indexOf('await prepareSchoolContent(') < output.indexOf('await writeMigrationHealth(migrationLaunch,\'starting\''))
    assert.throws(() => withSchoolContent(output, platform))
    execFileSync(process.execPath, ['--input-type=module', '--check'], { input: output })
  }
})
test('Windows and Mac keep the CLI and wrap only its shell stage', async t => {
  const sandbox = await temp(t)
  const coreRoot = join(sandbox, 'core')
  const alias = join(sandbox, 'linked-core')
  const dir = join(coreRoot, 'scripts')
  await mkdir(join(dir, 'lib'), { recursive: true })
  await symlink(coreRoot, alias, process.platform === 'win32' ? 'junction' : 'dir')
  await writeFile(join(dir, 'lib/stage-runner.mjs'), 'export const stage = definition => ({definition})')
  await writeFile(join(dir, 'lib/pinned-source-stages.mjs'), "export const pinnedSourceStages = () => [{name:'audit'},{name:'shell'}]")
  for (const platform of ['windows', 'macos']) {
    const cli = join(dir, 'ci-eduwork-' + platform + '-release.mjs')
    await writeFile(cli, `import { pinnedSourceStages } from './lib/pinned-source-stages.mjs'
      const stages = pinnedSourceStages({coreRoot: process.argv[2]})
      if (stages[0].name !== 'audit' || !stages[1].definition.clean.includes('school-shell-source')) throw Error('Missing school shell')`)
    const preload = new URL('../release/school-desktop.mjs', import.meta.url).href
    const run = (file, root) => execFileSync(process.execPath, ['--import', preload, file, root], { stdio: 'pipe' })
    run(cli, coreRoot)
    run(join(alias, 'scripts', 'ci-eduwork-' + platform + '-release.mjs'), alias)
    assert.throws(() => run(cli, sandbox), /AssertionError/)
  }
})
