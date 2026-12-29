// Adapt only the temporary Electron shell before the pinned compiler runs.
// Source audit, product assembly, tools and packaging use the original checkout.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { withLinuxExamples } from './linux-shell.mjs'

const digest = text => createHash('sha256').update(text).digest('hex')
const adapter = 'dsh-electron/src/product.mjs'
const anchor = '  managedContent = await preparePublisherContent(contentUpdates, publisher, {'
const end = '    cancelled: () => startupCancelled,\n  })\n  check()'
const school = await readFile(new URL('./upgrade-content.mjs', import.meta.url), 'utf8')

export function withSchoolContent(source, platform) {
  assert.equal(digest(source), '198224c6f604c17532e2a940bfb6ea0abc6613ff448e939b7330d6abecbfb638',
    'Review the pinned publisher bootstrap before adapting it')
  if (platform === 'linux') source = withLinuxExamples(source)
  assert.equal(source.split(anchor).length, 2)
  assert.equal(source.split(end).length, 2)
  assert.ok(source.indexOf(end) > source.indexOf(anchor))
  return source.replace(anchor, anchor.replace('preparePublisherContent', 'prepareSchoolContent'))
    .replace(end, `    cancelled: () => startupCancelled,
  }, {
    trusted: trustedUpdates?.contentUpdates, customConfig: Boolean(process.env.EDUWORK_CONFIG_FILE),
    logs: paths.logs, version: settings.productVersion, launch: migrationLaunch, check,
    compare: compareSchoolVersions, prepare: preparePublisherContent,
  })
  check()`) + "\nimport { compareVersions as compareSchoolVersions } from './content-update-protocol.mjs'\n" + school
}

export function schoolStages(pinnedSourceStages, stage, options) {
  const original = pinnedSourceStages(options)
  assert.equal(original.filter(s => s.name === 'shell').length, 1)
  return original.map(s => s.name !== 'shell' ? s : stage({ ...s.definition,
    clean: ['shell', 'school-shell-source'],
    inputs: async workspace => ({ ...await s.definition.inputs?.(workspace),
      schoolShell: digest(await readFile(import.meta.filename)), sync: digest(school),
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
      const adapted = withSchoolContent(await readFile(path, 'utf8'), process.platform)
      await writeFile(path, adapted)
      const stages = pinnedSourceStages({ ...options, coreRoot: scratch })
      await stages.find(entry => entry.name === 'shell').run(workspace)
      const receipt = JSON.parse(await readFile(workspace.resolvePath('shell/source-receipt.json'), 'utf8'))
      assert.equal(receipt.adapters[adapter], digest(adapted))
    },
  }))
}
