// A two-file school overlay; the core assembler still builds the client and Host.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { dirname, join, resolve, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const here = dirname(fileURLToPath(import.meta.url))
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
export const overlayFiles = ['lib/sidebar-client.js', 'package.json']
export function adaptSettings(source) {
  const anchor = "export const SIDEBAR_SETTINGS = 'eduwork-browser'"
  assert.equal(source.split(anchor).length, 2, 'Browser settings anchor must occur exactly once')
  return source.replace(anchor, "export const SIDEBAR_SETTINGS = 'ecnu-browser'")
}
export async function checkOverlayFiles(output) {
  const files = (await readdir(output, { recursive: true, withFileTypes: true }))
    .filter(entry => !entry.isDirectory()).map(entry => relative(output, join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort()
  assert.deepEqual(files, overlayFiles, 'Browser overlay must contain only the manifest and frontend helper')
}
export async function buildBrowserOverlay({ core, output = join(here, 'overlay'), check = false }) {
  core = resolve(core); output = resolve(output)
  const distance = relative(core, output)
  assert.ok(isAbsolute(distance) || distance === '..' || distance.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')), 'Overlay must be outside the core checkout')
  const lock = JSON.parse(await readFile(join(here, 'upstream-lock.json'), 'utf8'))
  const root = join(core, 'dsh-plugins/browser-upstream')
  const sources = {}
  for (const [file, hash] of Object.entries(lock.inputs)) {
    sources[file] = await readFile(join(root, file))
    assert.equal(digest(sources[file]), hash, 'Browser upstream changed: ' + file)
  }
  const manifest = JSON.parse(sources['package.json'])
  assert.equal(manifest.name, '@eduwork/dsh-browser-upstream')
  const adapted = Buffer.from(adaptSettings(sources['lib/sidebar-client.js'].toString('utf8')))
  const artifacts = { 'package.json': sources['package.json'], 'lib/sidebar-client.js': adapted }
  for (const [file, bytes] of Object.entries(artifacts)) {
    const target = join(output, file)
    if (check) assert.deepEqual(await readFile(target), bytes, 'Stale browser overlay: ' + file)
    else { await mkdir(dirname(target), { recursive: true }); await writeFile(target, bytes) }
  }
  await checkOverlayFiles(output)
  return { name: manifest.name, settings: 'ecnu-browser', inputs: lock.inputs,
    outputs: Object.fromEntries(Object.entries(artifacts).map(([file, bytes]) => [file, digest(bytes)])) }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { core: { type: 'string' }, output: { type: 'string' }, check: { type: 'boolean' } } })
  assert.ok(values.core, 'Use --core <pinned core checkout> [--check]')
  console.log(JSON.stringify(await buildBrowserOverlay(values), null, 2))
}
