// Prepare a private, unsigned input for the pinned core's create-content-update.
// Keep the other component from THIS platform and channel, including any extra online Skills.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { checkSuccessor, descriptors, readChannel, verifySkills } from './verify-skills-feed.mjs'
import { schoolSkills, snapshotFiles } from './skills-files.mjs'

const json = async path => JSON.parse(await readFile(path, 'utf8'))
const write = (path, data) => writeFile(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })

// create-content-update visits siblings in English name order, then descends.
// Preview that exact order before comparing a replacement to the signed files.
function inSigningOrder(a, b) {
  const left = a.path.split('/'), right = b.path.split('/')
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const order = left[i].localeCompare(right[i], 'en')
    if (order) return order
  }
  return left.length - right.length
}

export async function preparePlan({ core, product, source, channel, output, revision, migration, configurationPlan, snapshot, replace = [], fetchImpl = fetch }) {
  if (replace.length && (migration || !snapshot)) throw Error('Only select replacements when updating Skills')
  if (!['stable', 'development'].includes(channel) || !source) throw Error('Unknown channel or platform')
  if (Boolean(snapshot) === Boolean(configurationPlan) || (migration && !snapshot))
    throw Error('Select a complete Skills snapshot or a configuration plan. Migration requires a snapshot.')
  const identity = await json(join(product, 'assembly.json'))
  if (identity.distribution !== 'eduwork-chatecnu') throw Error('Expected a school product')
  const seed = join(product, 'resources/desktop/eduwork.jsonc')
  const { platform, previous, current } = source
  const { manifest, bundle } = await readChannel({ core, identity, seed, platform, channel, fetchImpl,
    descriptor: migration ? previous : current })
  if (migration) {
    const url = current.contentUpdates.baseURL + '/' + channel + '/latest.json'
    const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(20000), headers: { 'Cache-Control': 'no-cache' } })
    await response.body?.cancel()
    if (response.status !== 404) throw Error('Migration requires an unpublished target (404)')
  }
  if (!Number.isSafeInteger(revision) || revision <= manifest.revision) throw Error('Increase the release revision')
  if (migration && bundle.skills) throw Error('Expected previous configuration-only feed')
  const { compareVersions, validateRequirements, incompatible } =
    await import(pathToFileURL(join(core, 'dsh-host/content-update-protocol.mjs')))
  const { contentCapabilities } = await import(pathToFileURL(join(core, 'dsh-host/content-updates.mjs')))
  const env = { platform, version: identity.version, dshVersion: identity.dshVersion, capabilities: contentCapabilities(identity) }
  const requires = structuredClone(manifest.requires)
  const include = input => {
    validateRequirements(input)
    const reason = incompatible(input, env)
    if (reason) throw Error(reason)
    if (compareVersions(input.minClient, requires.minClient) > 0) requires.minClient = input.minClient
    if (input.maxClientExclusive && (!requires.maxClientExclusive || compareVersions(input.maxClientExclusive, requires.maxClientExclusive) < 0))
      requires.maxClientExclusive = input.maxClientExclusive
    if (input.dsh) requires.dsh = input.dsh
    requires.capabilities = [...new Set([...requires.capabilities, ...input.capabilities])]
  }
  requires.platforms = [platform]
  const baseline = await schoolSkills(product)
  let configuration = bundle.configuration, calendars = manifest.academicCalendars, configRevision = manifest.components.configuration
  let skills, files
  if (snapshot) {
    skills = await json(join(snapshot, 'skills.json'))
    if (skills.path !== 'skills' || !Number.isSafeInteger(skills.revision) || skills.revision <= (manifest.components.skills ?? 0))
      throw Error('Increase the Skills revision')
    files = await snapshotFiles(resolve(snapshot, skills.path))
    if (!migration) {
      // Only explicitly replaced directories may differ. Preserve online-only files, including shared references.
      const names = new Set(replace)
      const changed = path => names.has(path.split('/')[0])
      if (!names.size || replace.some(name => !files.some(row => changed(row.path) && row.path.startsWith(name + '/'))))
        throw Error('Select the Skill directories to replace')
      files = [...bundle.skills.files.filter(row => !changed(row.path)), ...files.filter(row => changed(row.path))]
      files.sort(inSigningOrder)
      skills.entries = [...bundle.skills.entries.filter(row => !names.has(row.name)), ...skills.entries.filter(row => names.has(row.name))]
    }
    for (const entry of skills.entries) include(entry.requires)
    verifySkills(baseline, { entries: skills.entries, files }, migration)
  } else {
    const input = await json(configurationPlan)
    if (input.channel !== channel || input.revision !== revision || input.skills ||
        !Number.isSafeInteger(input.configuration?.revision) || input.configuration.revision <= configRevision)
      throw Error('Expected a newer configuration-only plan for the selected channel')
    include(input.requires)
    const dir = dirname(configurationPlan)
    configRevision = input.configuration.revision
    configuration = await json(resolve(dir, input.configuration.path))
    if (input.configuration.academicCalendars) {
      calendars = await Promise.all(input.configuration.academicCalendars.map(path => json(resolve(dir, path))))
      if (!calendars.length) throw Error('Expected a complete calendar snapshot')
    }
    verifySkills(baseline, bundle.skills, false)
    files = bundle.skills.files
    skills = { path: 'skills', revision: manifest.components.skills, entries: bundle.skills.entries }
  }
  const plan = { channel, revision, requires, configuration: { path: 'configuration.json', revision: configRevision }, skills }
  if (!migration) {
    const other = await readChannel({ core, identity, seed, platform, descriptor: current, fetchImpl,
      channel: channel === 'stable' ? 'development' : 'stable' })
    if (revision <= other.manifest.revision) throw Error('Increase the release revision across both channels')
    const candidate = {
      manifest: { revision, components: { configuration: configRevision, skills: skills.revision }, academicCalendars: calendars },
      bundle: { configuration, skills: { entries: skills.entries, files } },
    }
    for (const prior of [{ manifest, bundle }, other]) checkSuccessor(prior, candidate)
  }
  const { loadUserConfig } = await import(pathToFileURL(join(core, 'dsh-host/user-config.mjs')))
  if (!configuration.organizations?.length) throw Error('Missing school configuration')
  loadUserConfig(seed, { overlay: configuration })
  await mkdir(output)
  if (calendars) {
    plan.configuration.academicCalendars = []
    for (const [index, year] of calendars.entries()) {
      const path = 'calendar-' + index + '.json'
      await write(join(output, path), year)
      plan.configuration.academicCalendars.push(path)
    }
  }
  for (const file of files) {
    const dest = join(output, 'skills', file.path)
    await mkdir(dirname(dest), { recursive: true })
    await writeFile(dest, Buffer.from(file.data, 'base64'), { flag: 'wx' })
  }
  await write(join(output, 'configuration.json'), configuration)
  await write(join(output, 'bootstrap.json'), { schemaVersion: 1, contentUpdates: current.contentUpdates })
  await write(join(output, 'plan.json'), plan)
  return { channel, platform, revision, previousSHA256: manifest.bundle.sha256, configuration: configRevision,
    skills: skills.revision, count: skills.entries.length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: {
    core: { type: 'string' }, product: { type: 'string' }, output: { type: 'string' },
    platform: { type: 'string' }, channel: { type: 'string' }, revision: { type: 'string' },
    replace: { type: 'string', multiple: true },
    migration: { type: 'boolean' }, snapshot: { type: 'string' }, 'configuration-plan': { type: 'string' },
  } })
  const source = (await descriptors()).find(item => item.directory === values.platform)
  console.log(await preparePlan({ ...values, source, core: resolve(values.core), product: resolve(values.product),
    output: resolve(values.output), revision: Number(values.revision), configurationPlan: values['configuration-plan'] }))
}
