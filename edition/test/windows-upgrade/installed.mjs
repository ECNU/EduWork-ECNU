// Disposable Windows runner only. The caller verifies both Authenticode signatures,
// the installer feed metadata, installer digest and blockmap before invoking this scenario.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {lstat, mkdir, readFile, writeFile} from 'node:fs/promises'
import {basename, dirname, join} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {promisify} from 'node:util'
import {feedURL, installerPolicy, setupFile} from '../../release/windows-signing/installed-id.mjs'
import {seedHistory, userSettings} from './shared.mjs'

const exec = promisify(execFile)
const distribution = 'eduwork-chatecnu'
const json = async file => JSON.parse(await readFile(file, 'utf8'))

function roots() {
  assert.equal(process.platform, 'win32')
  assert.equal(process.env.GITHUB_ACTIONS, 'true')
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
  assert.equal(process.env.GITHUB_REPOSITORY, 'ECNU/EduWork-ECNU')
  const local = process.env.LOCALAPPDATA
  const app = join(local, 'Programs', 'EduWork', distribution)
  const state = join(local, 'EduWork', distribution)
  return {app, state, exe: join(app, 'EduWork-Electron.exe')}
}

async function windows(script, values = {}) {
  const {state, exe} = roots()
  const env = {...process.env, QA_EXE: exe, EDUWORK_CONFIG_FILE: join(state, 'config/eduwork.jsonc'), ...values}
  for (const key of ['GITHUB_TOKEN', 'GH_TOKEN', 'ELECTRON_RUN_AS_NODE', 'DSH_HOME', 'EDUWORK_DESKTOP_TEST_DATA_ROOT',
    'EDUWORK_APPROVED_MIGRATION_SHA256']) delete env[key]
  await exec('pwsh', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'\n" + script],
    {windowsHide: true, env})
}

const links = `
  $shell = New-Object -ComObject WScript.Shell
  $desktop = [Environment]::GetFolderPath('DesktopDirectory')
  $menu = [Environment]::GetFolderPath('Programs')
  function Find-InstalledLink($folder, $recursive) {
    foreach ($entry in Get-ChildItem -LiteralPath $folder -Filter '*.lnk' -File -Recurse:$recursive) {
      $link = $shell.CreateShortcut($entry.FullName)
      if ($link.TargetPath -eq $env:QA_EXE -and !$link.Arguments) { return $entry.FullName }
    }
    throw 'Missing direct shortcut to the installed executable'
  }
`

// Also used after a portable import. Never create or repair links in this check.
export async function checkShortcuts() {
  await windows(links + `
    if (!(Test-Path -LiteralPath $env:QA_EXE -PathType Leaf)) { throw 'Missing installed app' }
    $null = Find-InstalledLink $menu $true
    $null = Find-InstalledLink $desktop $false
  `)
  return {startMenu: true, desktop: true}
}

async function checkLayout(version) {
  const {app, state} = roots()
  const settings = await json(join(app, 'resources/app/eduwork.desktop.json'))
  assert.equal(settings.distribution, distribution)
  assert.equal(settings.productVersion, version)
  assert.equal(settings.dataLayout, 'installed')
  assert.equal(settings.portableMigration, undefined)
  assert.equal(settings.updates.provider, 'generic')
  assert.equal(settings.updates.url, feedURL)
  assert.equal(settings.updates.defaultPolicy, installerPolicy(version).releaseChannel)
  assert.equal((await json(join(app, 'release.json'))).version, version)
  const packed = version === '0.5.1' || version === '0.5.2'
  if (packed) {
    const root = join(app, 'resources/product')
    assert.equal((await json(join(root, 'assembly.json'))).runtimeLayout, 'asar-dsh')
    assert((await lstat(join(root, 'app.asar'))).isFile())
    assert((await lstat(join(root, 'app.asar.unpacked/dsh'))).isDirectory())
    await assert.rejects(lstat(join(root, 'd')), {code:'ENOENT'})
  }
  const yaml = await readFile(join(app, 'resources/app-update.yml'), 'utf8')
  assert(yaml.split(/\r?\n/).includes('url: ' + JSON.stringify(feedURL)))
  for (const file of [join(dirname(state), distribution + '.portable-migration.json'),
    join(state, '.eduwork-migration.json'), join(state, '.eduwork-migration-workspaces.json')]) {
    await assert.rejects(lstat(file), {code: 'ENOENT'})
  }
  return packed
}

// Wait for a fresh native bridge receipt and the real window, then use normal
// window close. A stale receipt, early exit or tray-only process cannot pass.
export async function acceptLaunch(log, version, previous, updated) {
  for (const end = Date.now() + 180_000; Date.now() < end; await sleep(500)) {
    const start = await json(log).catch(error => {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
    })
    if (!start || start.startedAt === previous) continue
    assert.equal(start.productVersion, version)
    assert.equal(typeof start.startedAt, 'string')
    assert(Number.isSafeInteger(start.pid) && start.pid > 0)
    // The native bridge writes its receipt while the BootPage can still be
    // visible. Let the Host commit any first-start configuration before quit.
    const journal = join(roots().state, 'data/configuration/state.json')
    await sleep(10000)
    const config = await json(journal).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (config?.trial) continue
    console.log('installed-start', {pid: start.pid, updated, revision: start.configurationRevision, initialized: config?.initialized})
    await windows(`
      $p = Get-Process -Id ([int]$env:QA_PID)
      $null = $p.Handle
      if ($p.Path -ne $env:QA_EXE) { throw 'Unexpected executable' }
      $command = (Get-CimInstance Win32_Process -Filter "ProcessId=$($p.Id)").CommandLine
      if (!$command -or $command -match 'portable-migration' -or
          (($command -match '(?:^|\\s)--updated(?:\\s|$)') -ne ($env:QA_UPDATE -eq '1'))) {
        throw 'Unexpected restart arguments'
      }
      for ($i=0; $i -lt 120; $i++) {
        if ($p.MainWindowHandle -ne [IntPtr]::Zero -and $p.Responding) { break }
        Start-Sleep -Milliseconds 500
        $p.Refresh()
        if ($p.HasExited) { throw 'Desktop exited before showing a window' }
      }
      if ($p.MainWindowHandle -eq [IntPtr]::Zero) { throw 'Desktop window not visible' }
      if (!$p.Responding) { throw 'Desktop not responding' }
      if (!$p.CloseMainWindow() -or !$p.WaitForExit(60000) -or $p.ExitCode -ne 0) {
        throw 'Desktop did not shut down cleanly'
      }
    `, {QA_PID: String(start.pid), QA_UPDATE: updated ? '1' : '0'})
    return start.startedAt
  }
  throw Error('Timed out waiting for the installed desktop')
}

export async function run({oldSetup, setup, intermediate, version, from, record}) {
  const {app, state} = roots()
  assert.equal(basename(oldSetup), setupFile(from))
  assert.equal(basename(setup), setupFile(version))
  for (const path of [app, state]) await assert.rejects(lstat(path), {code: 'ENOENT'})
  record('installed-install', {from})
  await windows(`
    $p = Start-Process -WindowStyle Hidden -FilePath $env:QA_SETUP -ArgumentList '/S','/currentuser' -PassThru -Wait
    exit $p.ExitCode
  `, {QA_SETUP: oldSetup})
  const packed = await checkLayout(from)
  // Simulate a user-created desktop shortcut. The installer creates only the
  // Start menu link. Do not seed any shortcuts after installing the upgrade.
  const config = join(state, 'config/eduwork.jsonc')
  const profile = join(state, 'data', distribution + '-electron')
  const log = join(profile, 'logs/desktop-start.json')
  await mkdir(dirname(config), {recursive: true})
  await writeFile(config, JSON.stringify(userSettings), {flag: 'wx'})
  await windows(links + `
    $target = Join-Path $desktop 'EduWork@ECNU.lnk'
    if (Test-Path -LiteralPath $target) { throw 'Expected an empty desktop slot' }
    $shortcut = $shell.CreateShortcut($target)
    $shortcut.TargetPath = $env:QA_EXE
    $shortcut.WorkingDirectory = Split-Path $env:QA_EXE
    $shortcut.Save()
    $entry = Find-InstalledLink $menu $true
    Invoke-Item -LiteralPath $entry
  `)
  let previous = await acceptLaunch(log, from, null, false)
  await checkShortcuts()
  const baseline = await readFile(config)
  const home = join(profile, 'dsh'), workspace = join(state, 'workspaces/qa')
  const markers = [join(home, 'attachments/qa/example.txt'), join(workspace, 'example.txt')]
  for (const path of markers) {
    await mkdir(dirname(path), {recursive: true})
    await writeFile(path, 'installed-' + from, {flag: 'wx'})
  }
  const history = await seedHistory(app, home, workspace, 'session-installed-upgrade', packed)
  const before = await readFile(history)
  assert(before.length > 0)
  record('installed-history', {layout: packed ? 'asar-dsh' : 'loose', bytes: before.length})
  async function preserved(version) {
    await checkLayout(version)
    await checkShortcuts()
    assert((await readFile(history)).subarray(0, before.length).equals(before), 'Session history lost or rewritten')
    assert(baseline.equals(await readFile(config)), 'Installed configuration changed')
    for (const path of markers) assert.equal(await readFile(path, 'utf8'), 'installed-' + from)
  }
  // Reproduce quitAndInstall(false, true) at the NSIS boundary. No /S, /D,
  // migration switch, feed redirection, or live release download. Wait for
  // Setup itself only, since its relaunched desktop must remain alive.
  const steps = intermediate ? [['0.5.1', intermediate], [version, setup]] : [[version, setup]]
  for (const [version, setup] of steps) {
    assert.equal(basename(setup), setupFile(version))
    record('installed-update', {from, version, desktopShortcut: 'user-created'})
    await windows(`
      $p = Start-Process -WindowStyle Hidden -FilePath $env:QA_SETUP -ArgumentList '--updated','--force-run' -PassThru
      if (!$p.WaitForExit(600000) -or $p.ExitCode -ne 0) { throw 'NSIS update failed' }
    `, {QA_SETUP: setup})
    const current = await acceptLaunch(log, version, previous, true)
    await preserved(version)
    record('installed-restart', {version, autoLaunch: true})
    await windows(links + `
      $entry = Find-InstalledLink $desktop $false
      Invoke-Item -LiteralPath $entry
    `)
    previous = await acceptLaunch(log, version, current, false)
    await preserved(version)
  }
  return {from, version, route: intermediate ? 'installed-chain' : 'installed-nsis', hops: steps.map(s=>s[0]), autoLaunch: true, desktopRestart: true,
    startMenu: true, desktopShortcut: 'user-created', history: true, attachment: true, workspace: true,
    configurationPreserved: true, migration: false}
}
