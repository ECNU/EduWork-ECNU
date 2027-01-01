import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { linuxDescriptor, linuxSource, checkLinuxSkills, reviewedOfficeSnapshot } from '../release/linux-feeds.mjs'
import { validateRun, validateRelease } from '../release/linux-append.mjs'
import { withLinuxExamples } from '../release/linux-shell.mjs'

const json = async path => JSON.parse(await readFile(new URL('../' + path, import.meta.url), 'utf8'))
test('signed Linux Skills still require the same file set and reject unreviewed differences', () => {
  const path = 'artifact-documents/SKILL.md', files = new Map([[path, Buffer.from('guide')]])
  const snapshot = { files: [{ path, data: Buffer.from('guide').toString('base64') }] }
  const identity = { dshVersion: '0.3.0-rc.5', version: '0.5.0-dev.20261225.1' }
  const manifest = { revision: 1, bundle: { sha256: 'd7b76a0f83f5996325670991d3ce8488882014a71d2c136b951614acc561d0f9' } }
  const check = () => checkLinuxSkills(files, snapshot, identity, manifest)
  check()
  files.set(path, Buffer.from('unreviewed'))
  assert.throws(check, /Unexpected Skill drift/)
  snapshot.files.push(snapshot.files[0])
  assert.throws(check)
  snapshot.files.length = 0
  assert.throws(check)
})

test('0.5.0 through 0.5.2 recognize only the reviewed, range-adjusted Office snapshot on rc.5', () => {
  const app = { dshVersion: '0.3.0-rc.5', version: '0.5.0' }
  const next = { revision: 2, bundle: { sha256: '3b4eda46394235a17e3e24a4d3570cf8668307d7304a167781e1fe38fbebbc56' } }
  const first = { revision: 1, bundle: { sha256: 'd7b76a0f83f5996325670991d3ce8488882014a71d2c136b951614acc561d0f9' } }
  const preview = { ...app, version: '0.5.0-dev.20261228.1' }
  assert.ok(reviewedOfficeSnapshot(app, next))
  assert.ok(reviewedOfficeSnapshot(preview, first) && reviewedOfficeSnapshot(preview, next))
  assert.ok(!reviewedOfficeSnapshot(app, first))
  assert.ok(!reviewedOfficeSnapshot(app, { ...next, revision: 3 }))
  assert.ok(!reviewedOfficeSnapshot(app, { ...next, bundle: first.bundle }))
  assert.ok(reviewedOfficeSnapshot({ ...app, version: '0.5.1' }, next))
  assert.ok(!reviewedOfficeSnapshot({ ...app, version: '0.5.1' }, first))
  const updated = { ...app, version: '0.5.2' }
  assert.ok(reviewedOfficeSnapshot(updated, next))
  assert.ok(!reviewedOfficeSnapshot(updated, first))
  assert.ok(!reviewedOfficeSnapshot({ ...app, version: '0.5.3' }, next))
  assert.ok(!reviewedOfficeSnapshot({ ...app, version: '0.5.2-dev.20270101.1' }, next))
  assert.ok(!reviewedOfficeSnapshot({ ...app, dshVersion: '0.3.0' }, next))
})

test('school Linux seeds examples only after publisher initialization, leaving other layouts alone', async () => {
  const src = await readFile(join(process.env.EDUWORK_CORE_ROOT, 'dsh-electron/src/product.mjs'), 'utf8')
  const adapted = withLinuxExamples(src.replaceAll('\r\n', '\n'))
  const pos = adapted.lastIndexOf('await initializeUserConfig(')
  assert.ok(pos > adapted.indexOf('await publisherBootstrap(') && pos < adapted.indexOf('user = loadUserConfig(paths.config)', pos))
  assert.match(adapted.slice(pos - 140, pos), /platform === 'linux'.*configurationOwnership === 'publisher'.*!process.env.EDUWORK_CONFIG_FILE/)
  assert.throws(() => withLinuxExamples(adapted))
})
test('Linux uses dedicated school feeds with the same publisher key and manual software updates', async () => {
  const linux = await json('desktop-split/publisher-bootstrap.linux.json')
  assert.deepEqual(linux, linuxDescriptor(await json('desktop-split/publisher-bootstrap.json')))
  assert.equal(linux.updates.provider, 'disabled')
  assert.ok(linux.contentUpdates.skills && linux.contentUpdates.configuration)
  const resources = (await json('distribution.json')).resources
  assert.deepEqual(resources.filter(row => row.target === 'desktop/publisher-bootstrap.linux.json'),
    [{ root: 'edition', source: 'edition/desktop-split/publisher-bootstrap.linux.json', target: 'desktop/publisher-bootstrap.linux.json' }])
})

test('pinned JSONC reader picks Linux over the default and rejects a Windows fallback', async t => {
  const product = await mkdtemp(join(tmpdir(), 'school-linux-'))
  t.after(() => rm(product, { recursive: true, force: true }))
  const dir = join(product, 'resources/desktop')
  await mkdir(dir, { recursive: true })
  for (const file of ['publisher-bootstrap.json', 'publisher-bootstrap.linux.json'])
    await cp(new URL('../desktop-split/' + file, import.meta.url), join(dir, file))
  const { parsed } = await linuxSource(process.env.EDUWORK_CORE_ROOT, product)
  assert.match(parsed.skillsBaseURL, /\/skills-v1\/linux$/)
  await cp(join(dir, 'publisher-bootstrap.json'), join(dir, 'publisher-bootstrap.linux.json'))
  await assert.rejects(linuxSource(process.env.EDUWORK_CORE_ROOT, product))
})

test('no PR artifact, alternate workflow, failed run or stale source can be published', () => {
  const run = { id: 123, event: 'workflow_dispatch', head_branch: 'main', head_sha: 'head', status: 'completed',
    conclusion: 'success', repository: { full_name: 'ECNU/EduWork-ECNU' }, path: '.github/workflows/linux-appimage.yml' }
  validateRun(run, '123', 'head')
  for (const change of [{ event: 'pull_request' }, { path: 'other' }, { head_sha: 'old' }, { conclusion: 'failure' }, { id: 124 }])
    assert.throws(() => validateRun({ ...run, ...change }, '123', 'head'))
  assert.throws(() => validateRelease({ id: 123 }, new Map()))
})
