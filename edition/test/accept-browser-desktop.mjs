// Run the core's full desktop acceptance against this exact school candidate.
// Only hosted native runners may open the disposable UI used by this check.
import assert from 'node:assert/strict'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { prepareInstalledProfile } from './installed-browser-profile.mjs'
import { waitForWorkbench } from './browser-startup.mjs'
import { makeRedactor, readEvidence } from '../release/collect-candidate-failure.mjs'

assert.equal(process.env.GITHUB_ACTIONS, 'true')
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.equal(process.env.GITHUB_REPOSITORY, 'ECNU/EduWork-ECNU')
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch')
const { values } = parseArgs({ options: { core: { type: 'string' }, candidate: { type: 'string' }, installed: { type: 'boolean' } } })
assert.ok(values.core && values.candidate, 'Use --core <pinned core> --candidate <native candidate workspace>')
const core = resolve(values.core), candidate = resolve(values.candidate)
const { runNode, sleep } = await import(pathToFileURL(join(core, 'scripts/lib/build-util.mjs')))
const json = async file => JSON.parse(await readFile(file, 'utf8'))
let product, executable, installedApp
if (process.platform === 'win32') {
  const app = values.installed
    ? join(process.env.LOCALAPPDATA, 'Programs/EduWork/eduwork-chatecnu')
    : join(candidate, 'unpacked/EduWork-ECNU')
  if (values.installed) installedApp = app
  product = join(app, 'resources/product'); executable = join(app, 'EduWork-Electron.exe')
} else {
  assert.equal(process.platform, 'darwin')
  const receipt = await json(join(candidate, 'desktop/release-receipt.json'))
  assert.match(receipt.applicationName, /^[^/\\]+\.app$/)
  const app = join(candidate, 'unpacked', receipt.applicationName)
  product = join(app, 'Contents/Resources/product'); executable = join(app, 'Contents/MacOS/Electron')
}
const identity = await json(join(product, 'assembly.json'))
const { productRuntimeRelativePath, productRuntimeLayout, RUNTIME_LAYOUT_ASAR_DSH } =
  await import(pathToFileURL(join(core, 'dsh-host/runtime-layout.mjs')))
const packed = productRuntimeLayout(identity) === RUNTIME_LAYOUT_ASAR_DSH
assert.equal(packed, Boolean(installedApp), 'Only the Windows installed product uses ASAR')
// Run the probes with the archive-aware loader. The desktop itself must
// never inherit Node mode, including when launched from this child.
if (packed && !process.versions.electron) {
  const { run } = await import(pathToFileURL(join(core, 'scripts/lib/build-util.mjs')))
  await run(executable, process.argv.slice(1), { env: { ELECTRON_RUN_AS_NODE: '1' } })
  process.exit(0)
}
const runtime = join(product, productRuntimeRelativePath(identity))
assert.equal(identity.distribution, 'eduwork-chatecnu')
// The candidate must contain the reviewed overlay before testing its behavior.
assert.deepEqual(await readFile(join(runtime, 'node_modules/@eduwork/dsh-browser-upstream/lib/sidebar-client.js')),
  await readFile(new URL('../adapters/browser/overlay/lib/sidebar-client.js', import.meta.url)))
const output = join(candidate, 'browser-desktop-acceptance')
const evidence = join(candidate, 'evidence-public/browser-desktop')
await mkdir(output); await mkdir(evidence, { recursive: true })
const config = join(output, 'eduwork.jsonc'), data = join(output, 'data')
await writeFile(config, JSON.stringify({ schemaVersion: 1, desktop: { closeAction: 'exit' }, updates: { provider: 'disabled' }, organizations: [{
  schemaVersion: 'dsh-oidc/v1alpha1', id: 'ci-example', displayName: 'CI example',
  oidc: { issuer: 'https://identity.example.test', clientId: 'synthetic-ci-client', scopes: ['openid', 'profile'] },
}] }))
// Installation was exercised on this runner. Make the same synthetic fresh
// choice as the public smoke test before launching the actual installed app.
const profile = installedApp
  ? await prepareInstalledProfile({ core, app: installedApp, output })
  : data
const logPrefix = installedApp ? 'data/data/' + identity.distribution + '-electron/logs/' : 'data/logs/'
const listener = createServer()
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve))
const port = listener.address().port
await new Promise(resolve => listener.close(resolve))
const cdp = `http://127.0.0.1:${port}`
const stdout = createWriteStream(join(output, 'stdout.log')), stderr = createWriteStream(join(output, 'stderr.log'))
const env = { ...process.env, EDUWORK_CONFIG_FILE: config, EDUWORK_DESKTOP_TEST_DATA_ROOT: data }
delete env.ELECTRON_RUN_AS_NODE
const app = spawn(executable, [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', '--use-mock-keychain'],
  { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
app.stdout.pipe(stdout); app.stderr.pipe(stderr)
let exited = false, launchError
app.once('error', error => { launchError = error; exited = true })
const stopped = new Promise(resolve => app.once('exit', () => { exited = true; resolve() }))
let failure, phase = 'launch'
try {
  const deadline = Date.now() + 180_000
  let ready = false
  for (; Date.now() < deadline; await sleep(500)) {
    if (exited) throw launchError ?? Error('School candidate exited before ready')
    const targets = await fetch(cdp + '/json/list', { signal: AbortSignal.timeout(3000) }).then(r => r.json()).catch(() => [])
    if (targets.some(target => target.url?.startsWith('dsh-app://app/'))) { ready = true; break }
  }
  assert.ok(ready, 'School desktop must become ready within acceptance limit')
  // CDP exposes the window before the renderer mounts. Finish startup within
  // the same launch budget before starting the core's timed UI interactions.
  phase = 'workbench-startup'
  const { chromium } = createRequire(join(runtime, 'package.json'))('playwright-core')
  await waitForWorkbench(chromium, cdp, identity.brand.product.name, deadline)
  console.log('School workbench ready for full desktop acceptance')
  phase = 'full-desktop'
  await runNode(join(core, 'dsh-electron/tests/desktop-smoke.mjs'), ['--product', product, '--cdp', cdp, '--data-root', profile, '--evidence', evidence])
  const result = await json(join(evidence, 'result.json'))
  assert.equal(result.scope, 'full-desktop')
  assert.equal(result.passed, true)
  assert.equal(result.checks.find(row => row.name === 'sidebar-page-at-desktop-width')?.passed, true)
} catch (error) {
  failure = error
} finally {
  try {
    if (!exited) {
      await runNode(join(core, 'scripts/close-release-test-desktop.mjs'), [product, cdp])
      assert.equal(await Promise.race([stopped.then(() => true), sleep(15_000).then(() => false)]), true, 'Isolated test app must quit')
    }
  } catch (error) {
    if (!failure) { failure = error; phase = 'cleanup' }
  } finally {
    // This process owns only the new isolated candidate, never a user's app.
    if (!exited) app.kill()
    app.stdout.unpipe(stdout); app.stderr.unpipe(stderr)
    await Promise.all([new Promise(resolve => stdout.end(resolve)), new Promise(resolve => stderr.end(resolve))])
  }
}
if (failure) {
  try {
    const { redactDiagnostic } = await import(pathToFileURL(join(core, 'dsh-host/diagnostics.mjs')))
    const redact = makeRedactor(redactDiagnostic, process.env)
    const report = { passed: false, phase, error: redact(failure.message).slice(0, 4096), logs: [] }
    for (const name of ['stdout.log', 'stderr.log', logPrefix + 'startup-error.log', logPrefix + 'desktop-host.log']) {
      const entry = { file: name, status: 'missing' }; report.logs.push(entry)
      try {
        const { body, ...status } = await readEvidence(output, name, 'log')
        Object.assign(entry, status)
        if (body !== undefined) {
          const text = redact(body)
          if (Buffer.byteLength(text) <= 128 * 1024) await writeFile(join(evidence, name.replaceAll('/', '-')), text)
          else entry.status = 'too-large-after-redaction'
        }
      } catch (error) { entry.status = error.code === 'ENOENT' ? 'missing' : 'refused' }
    }
    await writeFile(join(evidence, 'failure.json'), JSON.stringify(report, null, 2) + '\n')
  } catch { console.error('Could not retain browser acceptance diagnostics') }
  throw failure
}
