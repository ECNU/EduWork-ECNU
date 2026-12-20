import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { linuxDescriptor, linuxSource } from '../release/linux-feeds.mjs'
import { validateRun, validateRelease } from '../release/linux-append.mjs'
import { withLinuxExamples } from '../release/linux-shell.mjs'

const json = async path => JSON.parse(await readFile(new URL('../' + path, import.meta.url), 'utf8'))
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
