// Stage the full Skills component for the pinned core's create-content-update.
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { schoolSkills } from './skills-files.mjs'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  app: { type: 'string' }, core: { type: 'string' }, output: { type: 'string' },
  revision: { type: 'string' }, requires: { type: 'string' }, skill: { type: 'string', multiple: true, default: [] },
} })
const root = resolve(values.app), output = resolve(values.output), core = resolve(values.core)
const revision = Number(values.revision)
if (!Number.isSafeInteger(revision) || revision < 1) throw Error('A positive Skills revision is required')
const requires = JSON.parse(await readFile(values.requires, 'utf8'))
const fromCore = name => import(pathToFileURL(join(core, 'dsh-host', name)))
const { validateRequirements } = await fromCore('content-update-protocol.mjs')
validateRequirements(requires)
const { ContentUpdates } = await fromCore('content-updates.mjs')
const mac = basename(root).endsWith('.app')
const resources = join(root, mac ? 'Contents/Resources' : 'resources')
const product = join(resources, 'product')
const skillsManifestPath = mac ? join(resources, 'bundled-skills.json') : join(root, 'RELEASE-MANIFEST.json')
await new ContentUpdates({ root, product, skillsManifestPath, identity: {} }).unchangedBundledSkills()

const files = await schoolSkills(product, values.skill)
const exists = async path => {
  try { await lstat(path); return true } catch (e) { if (e.code === 'ENOENT') return false; throw e }
}
if (await exists(output)) throw Error('Output already exists: ' + output)
const staging = await mkdtemp(join(dirname(output), '.school-skills-'))
try {
  const skills = join(staging, 'skills'), entries = []
  await mkdir(skills)
  for (const [path, bytes] of files) {
    const dest = join(skills, path)
    await mkdir(dirname(dest), { recursive: true })
    await writeFile(dest, bytes, { flag: 'wx' })
    if (/^[^/]+\/SKILL\.md$/.test(path)) entries.push({ name: path.split('/')[0], requires })
  }
  await writeFile(join(staging, 'skills.json'), JSON.stringify({ revision, path: 'skills', entries }, null, 2) + '\n')
  await rename(staging, output)
} finally {
  await rm(staging, { recursive: true, force: true })
}
