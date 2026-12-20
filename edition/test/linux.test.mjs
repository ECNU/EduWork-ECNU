import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { linuxDescriptor } from '../release/linux-feeds.mjs'
import { validateRun, validateRelease } from '../release/linux-append.mjs'

const json = async path => JSON.parse(await readFile(new URL('../' + path, import.meta.url), 'utf8'))
test('Linux uses dedicated school feeds with the same publisher key and manual software updates', async () => {
  const linux = await json('desktop-split/publisher-bootstrap.linux.json')
  assert.deepEqual(linux, linuxDescriptor(await json('desktop-split/publisher-bootstrap.json')))
  assert.equal(linux.updates.provider, 'disabled')
  assert.ok(linux.contentUpdates.skills && linux.contentUpdates.configuration)
  const resources = (await json('distribution.json')).resources
  assert.deepEqual(resources.filter(row => row.target === 'desktop/publisher-bootstrap.linux.json'),
    [{ root: 'edition', source: 'edition/desktop-split/publisher-bootstrap.linux.json', target: 'desktop/publisher-bootstrap.linux.json' }])
})

test('no PR artifact, alternate workflow, failed run or stale source can be published', () => {
  const run = { id: 123, event: 'workflow_dispatch', head_branch: 'main', head_sha: 'head', status: 'completed',
    conclusion: 'success', repository: { full_name: 'ECNU/EduWork-ECNU' }, path: '.github/workflows/linux-appimage.yml' }
  validateRun(run, '123', 'head')
  for (const change of [{ event: 'pull_request' }, { path: 'other' }, { head_sha: 'old' }, { conclusion: 'failure' }, { id: 124 }])
    assert.throws(() => validateRun({ ...run, ...change }, '123', 'head'))
  assert.throws(() => validateRelease({ id: 123 }, new Map()))
})
