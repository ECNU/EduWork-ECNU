// Compare the Linux delivery against the approved school identity and local Skill files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readComponent, checkPair } from './verify-content-feeds.mjs'
import { schoolSkills } from './skills-files.mjs'

const json = async path => JSON.parse(await readFile(path, 'utf8'))
export function linuxDescriptor(windows) {
  const { contentUpdates } = windows
  const linux = url => {
    assert.match(url, /\/windows$/)
    return url.replace(/\/windows$/, '/linux')
  }
  return { schemaVersion: 1, updates: { provider: 'disabled' },
    contentUpdates: { ...contentUpdates, baseURL: linux(contentUpdates.baseURL),
      skillsBaseURL: linux(contentUpdates.skillsBaseURL) } }
}

export async function linuxSource(core, product) {
  const host = name => import(pathToFileURL(join(core, 'dsh-host', name + '.mjs')))
  const { contentUpdateSource } = await host('content-update-protocol')
  const { readPublisherBootstrap } = await host('publisher-bootstrap')
  const desktop = join(product, 'resources/desktop')
  const expected = linuxDescriptor(await json(join(desktop, 'publisher-bootstrap.json')))
  assert.deepEqual(await json(join(desktop, 'publisher-bootstrap.linux.json')), expected)
  const trusted = await readPublisherBootstrap({ ownership: 'publisher', product, platform: 'linux' })
  const parsed = contentUpdateSource(trusted.contentUpdates)
  // JSONC returns null-prototype records. Compare all their serialized fields.
  assert.deepEqual(structuredClone(parsed), contentUpdateSource(expected.contentUpdates))
  assert.equal(trusted.updates.provider, 'disabled')
  return { parsed, expected }
}

// rc.5 merges Office into one provider. The second snapshot only extends
// the client range of the same 17 Skills, leaving all 37 files unchanged.
// Pin both the complete signed snapshot and each differing local guide.
const officeGuides = new Map([
  ['artifact-documents/SKILL.md', '95d3bcb516b2e825c28f09b47f4bd5c5b213c94483bbf5676e4b933dd90b3239'],
  ['artifact-presentations/SKILL.md', '801dcd01f3d7852c4f63f4074cd460612519253c233f8f856c5eee5e044cbbbd'],
  ['artifact-spreadsheets/SKILL.md', 'c7c75f83dd6852c32e771630535276d98e8e524ecc868ee0d1bbfeabc2513e0d'],
])
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
export function reviewedOfficeSnapshot(identity, manifest) {
  if (identity.dshVersion !== '0.3.0-rc.5') return false
  const preview = identity.version.startsWith('0.5.0-dev.')
  if (manifest.revision === 1) {
    return preview && manifest.bundle.sha256 === 'd7b76a0f83f5996325670991d3ce8488882014a71d2c136b951614acc561d0f9'
  }
  return (['0.5.0', '0.5.1', '0.5.2'].includes(identity.version) || preview) && manifest.revision === 2 &&
    manifest.bundle.sha256 === '3b4eda46394235a17e3e24a4d3570cf8668307d7304a167781e1fe38fbebbc56'
}

export function checkLinuxSkills(files, snapshot, identity, manifest) {
  const delivered = new Map(snapshot.files.map(row => [row.path, Buffer.from(row.data, 'base64')]))
  assert.equal(delivered.size, snapshot.files.length)
  assert.equal(delivered.size, files.size)
  const previous = reviewedOfficeSnapshot(identity, manifest)
  for (const [path, bytes] of files) {
    const actual = delivered.get(path)
    assert.ok(actual?.length, 'Missing Skill: ' + path)
    if (bytes.equals(actual)) continue
    assert.ok(previous && officeGuides.get(path) === digest(bytes), 'Unexpected Skill drift: ' + path)
  }
}

export async function linuxFeeds({ core, product, selectedChannel = 'stable', fetchImpl }) {
  const { contentFeed } = await import(pathToFileURL(join(core, 'dsh-host/content-update-protocol.mjs')))
  const { parsed, expected } = await linuxSource(core, product)
  const identity = await json(join(product, 'assembly.json'))
  assert.equal(identity.distribution, 'eduwork-chatecnu')
  const desktop = join(product, 'resources/desktop')
  const seed = join(desktop, 'eduwork.jsonc'), files = await schoolSkills(product)
  const results = []
  let configuration
  for (const component of ['configuration', 'skills']) {
    const source = contentFeed(parsed, component), pair = []
    for (const channel of ['stable', 'development']) {
      const item = await readComponent({ core, source, component, identity, platform: 'linux',
        channel, seed, files, exact: false, fetchImpl })
      const { manifest, bundle } = item
      assert.deepEqual(manifest.requires.platforms, ['linux'])
      if (component === 'skills') checkLinuxSkills(files, bundle.skills, identity, manifest)
      if (component === 'configuration') {
        const scopes = bundle.configuration.organizations[0].auth.additionalScopes
        for (const scope of ['diagnostics.read', 'diagnostics.write']) assert.ok(scopes.includes(scope))
        if (channel === selectedChannel) configuration = bundle.configuration
      }
      pair.push(item)
      results.push({ component, channel, revision: manifest.revision, sha256: manifest.bundle.sha256 })
    }
    checkPair(component, ...pair)
  }
  return { results, configuration, descriptor: expected }
}
