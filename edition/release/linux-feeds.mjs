// Compare the Linux delivery against the approved school identity and local Skill files.
import assert from 'node:assert/strict'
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

export async function linuxFeeds({ core, product, fetchImpl }) {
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
        channel, seed, files, exact: true, fetchImpl })
      const { manifest, bundle } = item
      assert.deepEqual(manifest.requires.platforms, ['linux'])
      if (component === 'configuration') {
        const scopes = bundle.configuration.organizations[0].auth.additionalScopes
        for (const scope of ['diagnostics.read', 'diagnostics.write']) assert.ok(scopes.includes(scope))
        if (channel === 'stable') configuration = bundle.configuration
      }
      pair.push(item)
      results.push({ component, channel, revision: manifest.revision, sha256: manifest.bundle.sha256 })
    }
    checkPair(component, ...pair)
  }
  return { results, configuration, descriptor: expected }
}
