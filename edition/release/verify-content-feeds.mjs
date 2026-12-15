// Validate the same two trusted content feeds as the desktop. Never sign or upload.
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { schoolSkills } from './skills-files.mjs'

const json = async path => JSON.parse(await readFile(path, 'utf8'))
const hosts = [
  ['windows', 'win32', 'publisher-bootstrap.json'],
  ['macos', 'darwin', 'publisher-bootstrap.darwin.json'],
]

export async function descriptors(edition = fileURLToPath(new URL('..', import.meta.url))) {
  const build = await json(join(edition, 'desktop-build.json'))
  if (build.verifyPublisherBootstrap !== true || build.publisherDescriptors !== 'edition/desktop-split')
    throw Error('Expected split feeds with verified publisher bootstrap')
  const result = []
  for (const [directory, platform, file] of hosts) {
    const previous = await json(join(edition, 'desktop-020', file))
    const source = previous.contentUpdates
    const current = await json(join(edition, 'desktop-split', file))
    if (!source.baseURL.endsWith('/core-021-remote/' + directory) || !source.configuration || source.skills !== false)
      throw Error('Unexpected configuration source')
    const skillsBaseURL = source.baseURL.replace('/core-021-remote/', '/skills-v1/')
    const expected = { ...previous, contentUpdates: { ...source, skillsBaseURL, skills: true } }
    if (!isDeepStrictEqual(current, expected) || current.migrateFrom.includes(source.baseURL))
      throw Error('Unexpected descriptor change: ' + file)
    result.push({ directory, platform, file, previous, current })
  }
  return result
}

export function verifySkills(files, snapshot, exact) {
  const delivered = new Map(snapshot.files.map(row => [row.path, Buffer.from(row.data, 'base64')]))
  if (delivered.size !== snapshot.files.length) throw Error('Duplicate Skill file')
  if (exact && delivered.size !== files.size) throw Error('Different initial Skills file count')
  for (const [path, bytes] of files) {
    if (!delivered.get(path)?.length) throw Error('Incomplete Skills snapshot: ' + path)
    if (exact && !delivered.get(path).equals(bytes)) throw Error('Different initial Skill content: ' + path)
  }
  const entries = new Set(snapshot.entries.map(row => row.name))
  if (entries.size !== snapshot.entries.length) throw Error('Duplicate Skill name')
  for (const path of delivered.keys()) {
    if (path.endsWith('/SKILL.md') && !entries.has(path.slice(0, -9))) throw Error('Undeclared Skill: ' + path)
  }
  for (const { name } of snapshot.entries) {
    const markdown = delivered.get(name + '/SKILL.md')?.toString()
    const header = markdown?.split(/^---\s*$/m)[1]
    if (header?.match(/^name:\s*['"]?([\w.-]+)['"]?\s*$/m)?.[1] !== name)
      throw Error('Skill directory and metadata must match: ' + name)
  }
  const calendar = delivered.get('calendar-management/SKILL.md')?.toString()
  if (!calendar?.includes('<references/ecnu-guide.md>') || calendar.includes('../../resources/calendar/guide.md') ||
      !delivered.get('calendar-management/references/ecnu-guide.md')?.length)
    throw Error('Calendar reference must resolve inside the Skills cache')
}

export async function readComponent({ core, source, component, identity, platform, channel, seed, files, exact, fetchImpl }) {
  const host = name => import(pathToFileURL(join(core, 'dsh-host', name + '.mjs')))
  const { verifiedManifest, validateBundle, fetchContent, incompatible } = await host('content-update-protocol')
  const { contentCapabilities } = await host('content-updates')
  const env = { version: identity.version, platform, dshVersion: identity.dshVersion, capabilities: contentCapabilities(identity) }
  const get = (url, limit) => fetchContent(url, limit, { fetchImpl, signal: AbortSignal.timeout(20000) })
  const envelope = JSON.parse(await get(source.baseURL + '/' + channel + '/latest.json', 100000))
  const manifest = verifiedManifest(envelope, source, channel)
  if (!isDeepStrictEqual(Object.keys(manifest.components), [component])) throw Error('Unexpected feed component')
  const reason = incompatible(manifest.requires, env)
  if (reason) throw Error(reason)
  const bundle = validateBundle(await get(manifest.bundle.url, manifest.bundle.bytes), manifest, env)
  if (component === 'configuration') {
    if (!bundle.configuration.organizations?.length) throw Error('Missing school configuration')
    const { loadUserConfig } = await host('user-config')
    loadUserConfig(seed, { overlay: bundle.configuration })
  } else {
    if (manifest.academicCalendars !== undefined) throw Error('Calendars belong to the configuration feed')
    verifySkills(files, bundle.skills, exact)
  }
  return { manifest, bundle }
}

export function checkPair(component, a, b) {
  // Each feed has its own revision floor across software channels.
  const [older, newer] = [a, b].sort((x, y) => x.manifest.revision - y.manifest.revision)
  const before = older.manifest.components[component], after = newer.manifest.components[component]
  if (before > after || (before !== after && older.manifest.revision === newer.manifest.revision))
    throw Error('Conflicting component revision: ' + component)
  if (before === after && (!isDeepStrictEqual(older.bundle[component], newer.bundle[component]) ||
      !isDeepStrictEqual(older.manifest.academicCalendars, newer.manifest.academicCalendars)))
    throw Error('Conflicting snapshots: ' + component)
  for (const year of older.manifest.academicCalendars ?? []) {
    const next = newer.manifest.academicCalendars?.find(row => row.academicYear === year.academicYear)
    if (!next || next.revision < year.revision || (next.revision === year.revision && !isDeepStrictEqual(next, year)))
      throw Error('Missing or conflicting calendar revision: ' + year.academicYear)
  }
}

export async function checkFeeds({ core, product, exact = false, fetchImpl }) {
  const identity = await json(join(product, 'assembly.json'))
  if (identity.distribution !== 'eduwork-chatecnu') throw Error('Expected a school product')
  const { contentUpdateSource, contentFeed } = await import(pathToFileURL(join(core, 'dsh-host/content-update-protocol.mjs')))
  if (typeof contentFeed !== 'function') throw Error('Core does not support independent Skills feeds')
  const files = await schoolSkills(product)
  const desktop = join(product, 'resources/desktop'), seed = join(desktop, 'eduwork.jsonc')
  const checks = []
  for (const { directory, platform, file, current } of await descriptors()) {
    if (!isDeepStrictEqual(await json(join(desktop, file)), current)) throw Error('Descriptor mismatch: ' + file)
    const parsed = contentUpdateSource(current.contentUpdates)
    for (const component of ['configuration', 'skills']) {
      const source = contentFeed(parsed, component)
      const expected = component === 'configuration' ? current.contentUpdates.baseURL : current.contentUpdates.skillsBaseURL
      if (source.baseURL !== expected) throw Error('Unexpected feed selection')
      const pair = []
      for (const channel of ['stable', 'development']) {
        const item = await readComponent({ core, source, component, identity, platform, channel, seed, files, exact, fetchImpl })
        pair.push(item)
        const { manifest } = item
        checks.push({ directory, channel, component, revision: manifest.revision,
          componentRevision: manifest.components[component], sha256: manifest.bundle.sha256 })
      }
      checkPair(component, ...pair)
    }
  }
  return { version: identity.version, checks }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: {
    core: { type: 'string' }, product: { type: 'string' }, exact: { type: 'boolean' },
  } })
  console.log(JSON.stringify(await checkFeeds({ ...values, core: resolve(values.core), product: resolve(values.product) }), null, 2))
}
