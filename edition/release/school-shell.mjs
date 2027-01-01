// Linux alone seeds the school examples after publisher bootstrap.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { withLinuxExamples } from './linux-shell.mjs'

const digest = text => createHash('sha256').update(text).digest('hex')
const adapter = 'dsh-electron/src/product.mjs'
export function schoolStages(pinnedSourceStages, stage, options) {
  const original = pinnedSourceStages(options)
  assert.equal(original.filter(s => s.name === 'shell').length, 1)
  return original.map(s => s.name !== 'shell' ? s : stage({ ...s.definition,
    clean: ['shell', 'school-shell-source'],
    inputs: async workspace => ({ ...await s.definition.inputs?.(workspace),
      schoolShell: digest(await readFile(import.meta.filename)),
      linux: digest(await readFile(new URL('./linux-shell.mjs', import.meta.url))) }),
    run: async workspace => {
      const scratch = workspace.resolvePath('school-shell-source')
      await mkdir(scratch)
      for (const name of ['scripts', 'third_party', 'config', 'dsh-host', 'dsh-plugins/media-openai',
        'packages/dsh-academic-calendar', 'dsh-electron']) {
        await cp(join(options.coreRoot, name), join(scratch, name),
          { recursive: true, filter: path => basename(path) !== 'node_modules' })
      }
      const path = join(scratch, adapter)
      const source = await readFile(path, 'utf8')
      assert.equal(digest(source), '3b5ba5cb56733ed2f0095d3e797883ba17fc92780570165bad881cdcca8f73ba',
        'Review the pinned Linux publisher bootstrap before adapting it')
      const adapted = withLinuxExamples(source)
      await writeFile(path, adapted)
      const stages = pinnedSourceStages({ ...options, coreRoot: scratch })
      await stages.find(entry => entry.name === 'shell').run(workspace)
      const receipt = JSON.parse(await readFile(workspace.resolvePath('shell/source-receipt.json'), 'utf8'))
      assert.equal(receipt.adapters[adapter], digest(adapted))
    },
  }))
}
