import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readComponent, descriptors, checkPair, verifySkills } from '../release/verify-content-feeds.mjs'

const core = process.env.EDUWORK_CORE_ROOT
const { digest } = await import(pathToFileURL(join(core, 'dsh-host/content-update-protocol.mjs')))
const calendar = 'calendar-management/SKILL.md'
const guide = 'calendar-management/references/ecnu-guide.md'
const files = new Map([
  [calendar, Buffer.from('---\nname: calendar-management\n---\n[guide](<references/ecnu-guide.md>)')],
  [guide, Buffer.from('calendar instructions')],
  ['shared/references/readme.md', Buffer.from('shared')],
])
const requires = { minClient: '0.4.16', capabilities: [] }
const skills = {
  entries: [{ name: 'calendar-management', requires }],
  files: [...files].map(([path, b]) => ({ path, bytes: b.length, sha256: digest(b), data: b.toString('base64') })),
}

test('school descriptors preserve configuration, trust, migration and software channels', async () => {
  const rows = await descriptors()
  assert.deepEqual(rows.map(row => row.platform), ['win32', 'darwin'])
  for (const { current, previous, directory } of rows) {
    assert.equal(current.contentUpdates.baseURL, previous.contentUpdates.baseURL)
    assert.equal(current.contentUpdates.skillsBaseURL.endsWith('/skills-v1/' + directory), true)
    assert.deepEqual(current.updates, previous.updates)
    assert.deepEqual(current.migrateFrom, previous.migrateFrom)
    assert.deepEqual(current.configurationOnlySources, previous.configurationOnlySources)
    assert.equal(current.migrateFrom.includes(current.contentUpdates.baseURL), false)
    assert.equal(current.configurationOnlySources.includes(current.contentUpdates.skillsBaseURL), false)
  }
})

test('require a complete file snapshot including shared references and the relocated calendar guide', () => {
  verifySkills(files, skills, true)
  const changed = structuredClone(skills)
  changed.files[0].data = Buffer.from('other content').toString('base64')
  assert.throws(() => verifySkills(files, changed, true), /Different/)
  assert.throws(() => verifySkills(files, { ...skills, entries: [] }, false), /Undeclared/)
  assert.throws(() => verifySkills(files, { ...skills, files: skills.files.slice(0, -1) }, false), /Incomplete/)
  assert.throws(() => verifySkills(files, { ...skills, files: [...skills.files, skills.files[0]] }, false), /Duplicate/)
  assert.throws(() => verifySkills(files, { ...skills, files: skills.files.filter(f => f.path !== guide) }, false), /Incomplete/)
})

test('compare revisions only within each source and reject changed snapshots at a reused revision', () => {
  const item = (revision, number) => ({ manifest: { revision, components: { skills: number } }, bundle: { skills } })
  checkPair('skills', item(2, 1), item(1, 1))
  assert.throws(() => checkPair('skills', item(1, 2), item(2, 1)), /revision/)
  assert.throws(() => checkPair('skills', item(1, 1), item(1, 2)), /revision/)
  const other = structuredClone(item(2, 1))
  other.bundle.skills.files.pop()
  assert.throws(() => checkPair('skills', item(1, 1), other), /snapshots/)
})

test('a valid signature cannot substitute the other source, channel, platform or a joint bundle', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const source = { publisher: 'school', publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
    baseURL: 'https://example.test/skills-v1/windows', skills: true, configuration: false }
  const data = Buffer.from(JSON.stringify({ schemaVersion: 1, skills }))
  const bundle = { url: source.baseURL + '/bundles/test.json', bytes: data.length, sha256: digest(data) }
  const verify = async (extra, response = data) => {
    const payload = Buffer.from(JSON.stringify({ schemaVersion: 1, revision: 1, publisher: source.publisher,
      channel: 'development', components: { skills: 1 }, requires, bundle, ...extra }))
    const envelope = { schemaVersion: 1, payload: payload.toString('base64url'),
      signature: sign(null, payload, privateKey).toString('base64url') }
    const fetchImpl = async url => {
      if (url === source.baseURL + '/development/latest.json') return Response.json(envelope)
      if (url !== bundle.url) throw Error('Untrusted URL was fetched')
      return new Response(response)
    }
    return readComponent({ core, source, component: 'skills', identity: { version: '0.4.16', dshVersion: '0.2.2-rc.3' },
      platform: 'win32', channel: 'development', files, exact: true, fetchImpl })
  }
  assert.deepEqual((await verify({})).bundle.skills, skills)
  await assert.rejects(verify({ channel: 'stable' }))
  await assert.rejects(verify({ components: { configuration: 1, skills: 1 } }))
  await assert.rejects(verify({ requires: { ...requires, platforms: ['darwin'] } }))
  await assert.rejects(verify({ bundle: { ...bundle, url: 'https://example.test/core-021-remote/windows/test.json' } }),
    error => !error.message.includes('Untrusted URL was fetched'))
  await assert.rejects(verify({}, Buffer.from('corrupt')))
})
