// Build the school Linux shell in a scratch tree. The public checkout, upstream
// inputs and all Windows/macOS builds stay unchanged.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const digest = text => createHash('sha256').update(text).digest('hex')
const adapter = 'dsh-electron/src/product.mjs'
const anchor = "  if(settings.configurationOwnership==='publisher')await access(paths.config)"

export function withLinuxExamples(source) {
  assert.equal(digest(source), '198224c6f604c17532e2a940bfb6ea0abc6613ff448e939b7330d6abecbfb638',
    'Review the pinned publisher bootstrap before adapting it')
  assert.equal(source.split(anchor).length, 2)
  // Only after bootstrap creates the publisher-owned config. The public
  // initializer uses COPYFILE_EXCL and never replaces user examples.
  return source.replace(anchor, anchor + `
  if (process.platform === 'linux' && settings.configurationOwnership === 'publisher' && !process.env.EDUWORK_CONFIG_FILE)
    await initializeUserConfig({ product: paths.product, config: paths.config })`)
}

export async function buildLinuxShell(workspace, coreRoot, build) {
  const scratch = workspace.resolvePath('linux-shell-source')
  await mkdir(scratch)
  for (const name of await readdir(coreRoot)) {
    if (name === '.git') continue
    const src = join(coreRoot, name), dest = join(scratch, name)
    if (name === 'dsh-electron') await cp(src, dest, { recursive: true })
    else await symlink(src, dest)
  }
  const path = join(scratch, adapter)
  const adapted = withLinuxExamples(await readFile(path, 'utf8'))
  await writeFile(path, adapted)
  await build(scratch)
  const receipt = JSON.parse(await readFile(workspace.resolvePath('shell/source-receipt.json'), 'utf8'))
  assert.equal(receipt.adapters[adapter], digest(adapted))
}
