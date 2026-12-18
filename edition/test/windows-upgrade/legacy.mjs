// A pre-installer client consumes the full portable ZIP. Only the already
// downloaded pending record is synthetic. The original updater owns the swap,
// automatic launch, health handshake, commit and cleanup.
import assert from 'node:assert/strict'
import {execFileSync, spawn} from 'node:child_process'
import {once} from 'node:events'
import {copyFile, mkdir, readFile, stat, writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {createServer} from 'node:net'
import {basename, join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'
import {sha256File, writeJSON} from '../../release/windows-signing/util.mjs'
import {seedHistory, unzip} from './shared.mjs'

const read = async path => JSON.parse(await readFile(path, 'utf8'))
const executable = 'EduWork-Electron.exe'
const updater = 'resources/update/EduWork-Updater.exe'
const identity = 'resources/app/eduwork.desktop.json'

async function portable(app, version) {
  const manifest = await read(join(app, 'RELEASE-MANIFEST.json'))
  assert.equal(manifest.kind, 'eduwork-portable-release')
  assert.equal(manifest.launcherVersion, version)
  const desktop = await read(join(app, identity))
  assert.equal(desktop.productVersion, version)
  assert.equal(desktop.distribution, 'eduwork-chatecnu')
  assert.notEqual(desktop.dataLayout, 'installed')
  const digests = new Map(manifest.files.map(f => [f.path, f.sha256]))
  for (const file of [executable, identity, updater]) {
    assert.equal(await sha256File(join(app, file)), digests.get(file), file)
  }
  return digests.get(updater)
}

async function normalStart(app, env) {
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise(resolve => listener.close(resolve))
  const {chromium} = createRequire(join(app, 'resources/product/d/package.json'))('playwright-core')
  const child = spawn(join(app, executable), ['--remote-debugging-port=' + port, '--remote-debugging-address=127.0.0.1'],
    {cwd: app, env, windowsHide: true, stdio: 'ignore'})
  const done = once(child, 'exit')
  const endpoint = 'http://127.0.0.1:' + port
  for (let i = 0; i < 120; i++) {
    assert.equal(child.exitCode, null, 'Desktop exited before startup')
    if (await fetch(endpoint + '/json/version').then(r => r.ok, () => false)) break
    await delay(500)
  }
  const browser = await chromium.connectOverCDP(endpoint)
  try {
    let page
    for (let i = 0; i < 240; i++) {
      page = browser.contexts().flatMap(ctx => ctx.pages()).find(tab => tab.url().startsWith('dsh-app://app/'))
      if (page || !browser.isConnected()) break
      await delay(500)
    }
    assert(page, 'Desktop workbench must load')
    await page.getByRole('button', {name: /^(新建会话|新会话|New session|New chat)$/i, includeHidden: true})
      .first().waitFor({state: 'attached', timeout: 60_000})
    assert.equal(await page.evaluate(() => globalThis.__DSH_TRANSPORT__?.ownsHost), true)
  } finally {
    const cdp = await browser.newBrowserCDPSession()
    void cdp.send('Browser.close').catch(() => {})
    const [code] = await Promise.race([done, delay(60_000, [], {ref: false})])
    assert.equal(code, 0, 'Desktop must exit normally')
    await browser.close()
  }
}

export async function run({work, oldZip, zip, version, from, core, record}) {
  assert.equal(process.platform, 'win32')
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
  const app = await unzip(oldZip, join(work, 'old'))
  const original = await portable(app, from)
  const helper = join(work, 'original-updater.exe')
  await copyFile(join(app, updater), helper)
  assert.equal(await sha256File(helper), original)
  const state = join(app, 'data/state'), home = join(app, 'data/eduwork-chatecnu-electron/dsh')
  const workspace = join(app, 'workspace/legacy'), config = join(app, 'config/eduwork.jsonc')
  const env = {...process.env, EDUWORK_CONFIG_FILE: config}
  for (const key of ['GITHUB_TOKEN', 'ELECTRON_RUN_AS_NODE', 'DSH_HOME', 'EDUWORK_DESKTOP_TEST_DATA_ROOT']) delete env[key]
  const preferences = join(state, 'update-preferences.json')
  const policy = {schemaVersion: 1, policy: 'development', source: 'user'}
  await writeJSON(preferences, policy)
  const settings = {schemaVersion: 1, desktop: {closeAction: 'exit'}, updates: {provider: 'disabled'},
    organizations: [{schemaVersion: 'dsh-oidc/v1alpha1', id: 'ci-example', displayName: 'CI example',
      oidc: {issuer: 'https://identity.example.test', clientId: 'synthetic-ci-client', scopes: ['openid', 'profile']}}]}
  await writeFile(config, JSON.stringify(settings))
  const markers = [join(home, 'attachments/user.json'), join(workspace, '资料.json'), join(app, 'unmanaged.json')]
  for (const [index, file] of markers.entries()) await writeJSON(file, {fixture: index})
  const log = await seedHistory(app, home, workspace)
  const {parseTree, getNodeValue} = await import(pathToFileURL(join(core, 'dsh-host/vendor/jsonc-parser/parser.js')))
  const preserved = async history => {
    const bytes = await readFile(log)
    assert(history.length > 0 && bytes.subarray(0, history.length).equals(history), 'Session history lost or rewritten')
    for (const [index, file] of markers.entries()) assert.deepEqual(await read(file), {fixture: index})
    const errors = []
    const current = getNodeValue(parseTree(await readFile(config, 'utf8'), errors, {allowTrailingComma: true}))
    assert.deepEqual(errors, [])
    assert.partialDeepStrictEqual(JSON.parse(JSON.stringify(current)), settings)
    assert.partialDeepStrictEqual(await read(preferences), policy)
    return bytes
  }
  record('legacy-old-start', {from, updaterSHA256: original})
  const seeded = await readFile(log)
  await normalStart(app, env)
  const before = await preserved(seeded)
  const pending = join(state, 'updates/pending-update.json')
  const download = join(state, 'updates/downloads', version)
  await mkdir(download, {recursive: true})
  const staged = join(download, basename(zip))
  await copyFile(zip, staged)
  const sha256 = await sha256File(zip)
  await writeJSON(pending, {schemaVersion: 1, version, channel: 'development', flavor: 'offline',
    zipPath: staged, sha256, installDir: app, executableName: executable, restartArgs: [],
    state: 'ready', installOnNextStart: false, targetShell: 'electron', allowShellMigration: true,
    createdAt: new Date().toISOString()})
  record('legacy-apply-full', {version, sha256})
  const child = spawn(helper, ['apply-update', '--pending', pending, '--pid', '0'],
    {cwd: work, stdio: 'ignore', windowsHide: true, env: {...env, CHATECNU_UPDATE_HELPER_HEADLESS: '1'}})
  const [exit] = await once(child, 'exit')
  assert.equal(exit, 0, 'Original updater failed')
  for (const file of [pending, staged]) await assert.rejects(stat(file), {code: 'ENOENT'})
  await portable(app, version)
  record('legacy-committed', {portable: true, pendingRemoved: true})
  // The old updater deliberately drops restart arguments for Electron. Only
  // accept its own health-confirmed child, never a replacement test launch.
  execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $rows = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$env:UPDATER_PID" | Where-Object {
      $_.ExecutablePath -eq $env:PORTABLE_EXE -and $_.CommandLine.Contains('--update-health-file') -and $_.CommandLine.Contains($env:HEALTH_FILE)
    })
    if ($rows.Count -ne 1) { throw 'Expected one automatic desktop launch' }
    $app = Get-Process -Id $rows[0].ProcessId
    $null = $app.Handle
    for ($i = 0; $i -lt 60 -and $app.MainWindowHandle -eq 0; $i++) { Start-Sleep -Milliseconds 500; $app.Refresh() }
    if (!$app.CloseMainWindow() -or !$app.WaitForExit(60000) -or $app.ExitCode -ne 0) { throw 'Desktop did not quit cleanly' }
  `], {windowsHide: true, env: {...env, UPDATER_PID: String(child.pid), PORTABLE_EXE: join(app, executable),
    HEALTH_FILE: join(state, 'updates/transactions', version, 'health.ok')}})
  const committed = await preserved(before)
  record('legacy-restart', {automaticLaunch: true, historyBytes: committed.length})
  await normalStart(app, env)
  await preserved(committed)
  return {from, version, route: 'portable-full', updaterSHA256: original, automaticLaunch: true,
    normalRestart: true, history: true, workspace: true, attachment: true, settings: true, unmanaged: true}
}
