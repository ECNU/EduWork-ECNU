import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {mkdir, mkdtemp} from 'node:fs/promises'
import {join} from 'node:path'
import {prepare} from './inputs.mjs'

const {RUNNER_TEMP, GITHUB_ACTIONS, GITHUB_REPOSITORY, RUNNER_ENVIRONMENT} = process.env
assert.equal(process.platform, 'win32')
assert.equal(GITHUB_ACTIONS, 'true')
assert.equal(RUNNER_ENVIRONMENT, 'github-hosted')
assert.equal(GITHUB_REPOSITORY, 'ECNU/EduWork-ECNU')
const [scenario, from] = process.argv.slice(2)
assert(['legacy', 'migrate', 'installed', 'chain'].includes(scenario))
const root = await mkdtemp(join(RUNNER_TEMP, 'ew-'))
const work = join(root, 'work')
await mkdir(work)
const report = {scenario, from, run: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, steps: []}
function record(step, data = {}) {
  report.steps.push({step, at: new Date().toISOString(), ...data})
  writeFileSync(join(RUNNER_TEMP, 'windows-upgrade.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(step, data)
}

record('prepare')
try {
  const inputs = await prepare({root, scenario, from, record})
  assert(!process.env.GITHUB_TOKEN && !process.env.GH_TOKEN)
  const {run} = await import('./' + (scenario === 'chain' ? 'installed' : scenario) + '.mjs')
  const result = await run({work, record, ...inputs})
  assert.equal(result.version, inputs.version)
  assert.equal(result.from, from)
  record('passed', result)
} catch (error) {
  record('failed', {error: error.name})
  throw error
}
