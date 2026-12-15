import { createHash } from 'node:crypto'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

async function visit(files, path, name) {
  const info = await lstat(path)
  if (info.isFile()) files.set(name, await readFile(path))
  else if (info.isDirectory()) {
    const children = (await readdir(path)).sort((a, b) => a.localeCompare(b, 'en'))
    for (const child of children) await visit(files, join(path, child), name ? name + '/' + child : child)
  } else throw Error('Unsupported Skill file: ' + path)
}

export async function snapshotFiles(root) {
  const files = new Map()
  await visit(files, root, '')
  return [...files].map(([path, bytes]) => ({
    path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), data: bytes.toString('base64'),
  }))
}

// Use the same file set for staging and for checking the first signed delivery.
export async function schoolSkills(product, extra = []) {
  const sources = new Map()
  for (const name of await readdir(join(product, 'skills'))) sources.set(name, join(product, 'skills', name))
  const music = fileURLToPath(new URL('../skills/ecnu-music/', import.meta.url))
  for (const folder of [music, ...extra]) {
    const path = resolve(folder), name = basename(path)
    if (!/^[a-z][a-z0-9-]*$/.test(name) || !(await lstat(path)).isDirectory() || !(await lstat(join(path, 'SKILL.md'))).isFile())
      throw Error('Expected a named Skill directory with SKILL.md: ' + name)
    sources.set(name, path)
  }

  const files = new Map()
  for (const [name, path] of sources) await visit(files, path, name)

  // The cache has no sibling product/resources directory.
  const entry = 'calendar-management/SKILL.md', guide = 'calendar-management/references/ecnu-guide.md'
  const link = '<../../resources/calendar/guide.md>'
  const text = files.get(entry)?.toString('utf8')
  if (text?.includes(link)) {
    if (files.has(guide)) throw Error('Calendar guide already exists')
    await visit(files, join(product, 'resources/calendar/guide.md'), guide)
    files.set(entry, Buffer.from(text.replaceAll(link, '<references/ecnu-guide.md>')))
  }
  return files
}
