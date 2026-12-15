// Check the actual desktop descriptors and publisher feeds. No signing or uploads.
import { schoolSkills } from './skills-files.mjs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'

const edition = fileURLToPath(new URL('..', import.meta.url))
const json = async path => JSON.parse(await readFile(path, 'utf8'))
const hosts = [
  ['windows', 'win32', 'publisher-bootstrap.json'],
  ['macos', 'darwin', 'publisher-bootstrap.darwin.json'],
]

export async function descriptors() {
  const build = await json(join(edition, 'desktop-build.json'))
  if (build.verifyPublisherBootstrap !== true || build.publisherDescriptors !== 'edition/desktop-skills-v1')
    throw Error('Expected school Skills feed and verified first launch')
  const result = []
  for (const [directory, platform, file] of hosts) {
    const previous = await json(join(edition, 'desktop-020', file))
    const source = previous.contentUpdates
    if (!source.baseURL.endsWith('/core-021-remote/' + directory) || !source.configuration || source.skills !== false)
      throw Error('Unexpected previous source')
    const current = await json(join(edition, 'desktop-skills-v1', file))
    const expected = {
      ...previous,
      contentUpdates: { ...source, baseURL: source.baseURL.replace('/core-021-remote/', '/school-skills-v1/'), skills: true },
      migrateFrom: [source.baseURL, ...previous.migrateFrom],
      configurationOnlySources: [source.baseURL, ...previous.configurationOnlySources],
    }
    if (!isDeepStrictEqual(current, expected)) throw Error('Unexpected descriptor: ' + file)
    result.push({ directory, platform, file, previous, current })
  }
  return result
}

export function verifySkills(files, snapshot, exact) {
  const delivered = new Map(snapshot.files.map(row => [row.path, Buffer.from(row.data, 'base64')]))
  if (exact && delivered.size !== files.size) throw Error('Different initial Skills file count')
  for (const [path, bytes] of files) {
    if (!delivered.get(path)?.length) throw Error('Incomplete Skills snapshot: ' + path)
    if (exact && !delivered.get(path).equals(bytes)) throw Error('Different initial Skill content: ' + path)
  }
  const entries = new Set(snapshot.entries.map(row => row.name))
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

export async function readChannel({ core, identity, seed, descriptor, platform, channel, fetchImpl }) {
  const host = name => import(pathToFileURL(join(core, 'dsh-host', name + '.mjs')))
  const { verifiedManifest, validateBundle, fetchContent, incompatible, contentUpdateSource } = await host('content-update-protocol')
  const { contentCapabilities } = await host('content-updates')
  const { loadUserConfig } = await host('user-config')
  const env = { platform, version: identity.version, dshVersion: identity.dshVersion, capabilities: contentCapabilities(identity) }
  const get = (url, limit) => fetchContent(url, limit, { fetchImpl, signal: AbortSignal.timeout(20000) })
  const source = contentUpdateSource(descriptor.contentUpdates)
  const envelope = JSON.parse(await get(source.baseURL + '/' + channel + '/latest.json', 100000))
  const manifest = verifiedManifest(envelope, source, channel)
  const reason = incompatible(manifest.requires, env)
  if (reason) throw Error(reason)
  const bundle = validateBundle(await get(manifest.bundle.url, manifest.bundle.bytes), manifest, env)
  if (!bundle.configuration.organizations?.length) throw Error('Missing school configuration')
  loadUserConfig(seed, { overlay: bundle.configuration })
  return { manifest, bundle }
}

// The client keeps one revision floor per source, across both channels.
export function checkSuccessor(previous, next) {
  const prior = previous.manifest, current = next.manifest
  if (current.revision < prior.revision) throw Error('Release revision decreased')
  for (const name of ['configuration', 'skills']) {
    const a = prior.components[name], b = current.components[name]
    if (b < a) throw Error('Component rollback: ' + name)
    if ((a === b || current.revision === prior.revision) &&
        (a !== b || !isDeepStrictEqual(previous.bundle[name], next.bundle[name])))
      throw Error('Conflicting revision: ' + name)
  }
  if (current.components.configuration === prior.components.configuration &&
      !isDeepStrictEqual(current.academicCalendars, prior.academicCalendars))
    throw Error('Changed calendars require a configuration revision')
  for (const year of prior.academicCalendars ?? []) {
    const replacement = current.academicCalendars?.find(row => row.academicYear === year.academicYear)
    if (!replacement || replacement.revision < year.revision ||
        (replacement.revision === year.revision && !isDeepStrictEqual(replacement, year)))
      throw Error('Missing or conflicting calendar revision: ' + year.academicYear)
  }
}

export async function checkChannels({ sources, files, migration, ...options }) {
  const checks = []
  for (const { directory, platform, previous, current } of sources) {
    const pair = []
    for (const channel of ['stable', 'development']) {
      const get = descriptor => readChannel({ ...options, descriptor, platform, channel })
      try {
        const { manifest, bundle } = await get(current)
        if (migration) {
          const old = await get(previous)
          if (old.manifest.components.skills !== undefined ||
              manifest.components.configuration !== old.manifest.components.configuration ||
              !isDeepStrictEqual(bundle.configuration, old.bundle.configuration) ||
              !isDeepStrictEqual(manifest.academicCalendars, old.manifest.academicCalendars))
            throw Error('Preserve configuration, revision and calendars during migration')
        }
        verifySkills(files, bundle.skills, migration)
        pair.push({ manifest, bundle })
        checks.push({ directory, channel, revision: manifest.revision, components: manifest.components,
          sha256: manifest.bundle.sha256, files: bundle.skills.files.length })
      } catch (error) {
        throw Error(directory + '/' + channel + ': ' + error.message, { cause: error })
      }
    }
    pair.sort((a, b) => a.manifest.revision - b.manifest.revision)
    checkSuccessor(pair[0], pair[1])
  }
  return checks
}

async function run() {
  const { values } = parseArgs({ options: {
    core: { type: 'string' }, product: { type: 'string' }, migration: { type: 'boolean' },
  } })
  const product = resolve(values.product), core = resolve(values.core)
  const identity = await json(join(product, 'assembly.json'))
  if (identity.distribution !== 'eduwork-chatecnu') throw Error('Expected a school product')
  const sources = await descriptors()
  const desktop = join(product, 'resources/desktop')
  for (const { file, current } of sources) {
    if (!isDeepStrictEqual(await json(join(desktop, file)), current))
      throw Error('Assembled publisher descriptor mismatch: ' + file)
  }
  const checks = await checkChannels({ core, identity, sources, files: await schoolSkills(product),
    seed: join(desktop, 'eduwork.jsonc'), migration: values.migration })
  console.log(JSON.stringify({ version: identity.version, checks }, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await run()
