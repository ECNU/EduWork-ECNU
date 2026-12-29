// The pinned Windows/macOS CLIs construct their own stage lists. Route only
// their one static stage import through the same school adapter as Linux.
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { basename, dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { schoolStages } from './school-shell.mjs'

// Node resolves the CLI's parent URL through symlinks (including macOS /var).
const entry = realpathSync(process.argv[1])
assert.match(basename(entry), /^ci-eduwork-(windows|macos)-release\.mjs$/)
const cli = pathToFileURL(resolve(entry))
const root = resolve(dirname(entry), '..')
const { pinnedSourceStages: original } = await import(new URL('./lib/pinned-source-stages.mjs', cli))
const { stage } = await import(new URL('./lib/stage-runner.mjs', cli))
let selected = false
export function pinnedSourceStages(options) {
  assert.equal(realpathSync(options.coreRoot), root)
  selected = true
  return schoolStages(original, stage, options)
}
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === cli.href && specifier === './lib/pinned-source-stages.mjs')
      return { url: import.meta.url, shortCircuit: true }
    return next(specifier, context)
  },
})
process.once('exit', code => {
  if (!code) assert.ok(selected, 'The school shell stage was not selected')
})
