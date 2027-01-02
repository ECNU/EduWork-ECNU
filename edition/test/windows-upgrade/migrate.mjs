import assert from 'node:assert/strict'
import {execFileSync, spawn} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {constants, existsSync} from 'node:fs'
import {copyFile, mkdir, mkdtemp, readFile, realpath, stat, writeFile} from 'node:fs/promises'
import {basename, dirname, join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {sha256File as sha256} from '../../release/windows-signing/util.mjs'
import {acceptLaunch, checkShortcuts} from './installed.mjs'
import {seedHistory, unzip, userSettings} from './shared.mjs'

const distribution = 'eduwork-chatecnu'
const desktopFile = 'resources/app/eduwork.desktop.json'
const exe = 'EduWork-Electron.exe'
const read = async file => JSON.parse(await readFile(file, 'utf8'))
const dialog = fileURLToPath(new URL('./migrate-dialog.ps1', import.meta.url))

async function waitFor(description, predicate) {
  const deadline = Date.now() + 240_000
  while (!predicate()) {
    if (Date.now() >= deadline) throw Error('Timed out waiting for ' + description)
    await delay(400)
  }
}

// Exercise the packaged importer's actual workspace/session remap. All content
// is synthetic. Do not sign in or depend on a model or an online update feed.
async function seed(source, target, sessionProjectKey, sessionDirectoryCwd) {
  const home = join('data', distribution + '-electron', 'dsh')
  const folder = '迁移样例', workspace = join(source, folder), moved = join(target, 'workspaces', folder)
  const id = randomUUID(), marker = randomUUID()
  const registry = join(home, 'storages', 'workspace.json')
  const shared = [
    [join(home, 'attachments', id, 'sample.txt'), marker],
    [join(home, 'profiles', 'sample', 'cordis.patch.yml'), '# ' + marker + '\n[]\n'],
  ]
  const originals = [
    ...shared, [join(folder, 'source.txt'), marker],
    [registry, JSON.stringify({
      unit: {name: 'workspace', version: 2},
      global: {initialized: true, workspaceIds: ['sample'], archivedSessionIds: [], pinnedSessionIds: [], defaultWorkspaceId: 'sample'},
      tables: {workspaces: {sample: {path: workspace, title: marker, sessionIds: [id]}}},
    })],
  ]
  for (const [relative, contents] of originals) {
    const file = join(source, relative)
    await mkdir(dirname(file), {recursive: true})
    await writeFile(file, contents, {flag: 'wx'})
  }
  const log = await seedHistory(source, join(source, home), workspace, id)
  assert.equal(await sessionDirectoryCwd(dirname(log)), workspace)
  const history = await readFile(log)
  // The first checksummed Zstandard frame has a path-dependent header.
  // Later frames contain the original events. New events may be appended.
  const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
  const events = history.indexOf(magic, 4)
  assert(events > 0, 'Expected a v4 history with an event frame')
  const originalExe = await sha256(join(source, exe))
  return {
    async unchanged() {
      assert(history.equals(await readFile(log)), 'Old history changed')
      for (const [relative, contents] of originals) assert.equal(await readFile(join(source, relative), 'utf8'), contents)
      assert.equal(await sha256(join(source, exe)), originalExe)
    },
    async imported(receipt) {
      assert.equal(receipt.workspacesMissing.length, 0)
      const move = receipt.workspacesMoved.find(row => row.id === 'sample')
      assert(move && move.from === workspace && move.to === moved, 'Workspace move missing from receipt')
      assert.equal((await read(join(target, registry))).tables.workspaces.sample.path, moved)
      assert.equal(await readFile(join(moved, 'source.txt'), 'utf8'), marker)
      const dir = join(target, home, 'sessions', sessionProjectKey(moved), id)
      assert.equal(await sessionDirectoryCwd(dir), moved)
      const imported = await readFile(join(dir, basename(log)))
      assert(imported.indexOf(history.subarray(events)) > 0, 'Lost original v4 session events')
      for (const [relative, contents] of shared) assert.equal(await readFile(join(target, relative), 'utf8'), contents)
    },
  }
}

// Substitute only the portable UI/download step. A short-lived Node parent
// hands the intent and verified cache entry to the original detached helper.
// Neither the approval digest nor the installed app launch is injected here.
function handoff(helper, id, installer, size, digest) {
  const parent = [
    "const {execFileSync} = require('node:child_process')",
    "execFileSync(process.argv[1], [...process.argv.slice(2), '--parent-pid', String(process.pid)], {stdio:'ignore',windowsHide:true})",
  ].join('\n')
  execFileSync(process.execPath, ['--input-type=commonjs', '-e', parent, helper, 'portable-migration',
    '--mode', 'install', '--distribution', distribution, '--intent', id, '--installer', installer,
    '--bytes', String(size), '--algorithm', 'sha256', '--digest', digest],
  {stdio: 'ignore', windowsHide: true, timeout: 45_000})
}

export async function run({work, oldZip, setup, version, from, core, record}) {
  assert.equal(process.platform, 'win32')
  assert.equal(from, version, 'Voluntary migration must use the same signed version')
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
  assert.equal(process.env.GITHUB_REPOSITORY, 'ECNU/EduWork-ECNU')
  assert(!process.env.EDUWORK_DESKTOP_TEST_DATA_ROOT && !process.env.EDUWORK_APPROVED_MIGRATION_SHA256)
  const module = name => import(pathToFileURL(join(core, 'dsh-electron', 'src', name + '.mjs')))
  const {migrationIntentStore} = await module('first-run-migration-intent')
  const {sessionProjectKey} = await module('portable-import')
  const {sessionDirectoryCwd} = await module('session-header-remap')
  const localAppData = await realpath(process.env.LOCALAPPDATA)
  const store = migrationIntentStore({localAppData, distribution})
  const target = join(store.directory, distribution)
  const installed = join(localAppData, 'Programs', 'EduWork', distribution)
  const cache = join(store.directory, distribution + '.portable-installers')
  const receiptPath = join(target, '.eduwork-migration.json')
  for (const file of [installed, target, store.path, cache]) assert(!existsSync(file), 'Expected a fresh Windows runner')
  const source = await realpath(await unzip(oldZip, join(work, 'portable')))
  const helper = join(source, 'resources', 'update', 'EduWork-Updater.exe')
  const identity = await read(join(source, desktopFile))
  assert.equal(identity.distribution, distribution)
  assert.equal(identity.productVersion, from)
  assert.equal(identity.portableMigration, true)
  assert.equal(basename(setup), identity.productName + '-Setup-' + version + '-x64.exe')
  const data = await seed(source, target, sessionProjectKey, sessionDirectoryCwd)
  const config = join(source, 'config/eduwork.jsonc')
  await writeFile(config, JSON.stringify(userSettings))
  const size = (await stat(setup)).size, digest = await sha256(setup)
  await mkdir(cache, {recursive: true})
  record('portable-ready', {from, version, helperSHA256: await sha256(helper), setupSHA256: digest})

  async function tryInstall(action) {
    const dir = await mkdtemp(join(cache, 'installer-' + process.pid + '-'))
    const installer = join(dir, basename(setup))
    await copyFile(setup, installer, constants.COPYFILE_EXCL)
    const intent = await store.write({sourceRoot: source, sourceVersion: from, installerVersion: version})
    handoff(helper, intent.id, installer, size, digest)
    record('portable-handoff', {action})
    execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', dialog, '-Action', action, '-Installer', installer],
      {stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true, timeout: 120_000})
    record('setup-confirmation', {action, default: 'cancel'})
    await waitFor('old helper to finish Setup', () => !existsSync(installer))
    return intent.id
  }

  await tryInstall('cancel')
  assert(!existsSync(store.path) && !existsSync(installed) && !existsSync(target), 'Cancel left migration or installation state')
  await data.unchanged()
  record('cancel-verified', {sourceIntact: true, installed: false, pending: false})

  const id = await tryInstall('accept')
  await waitFor('Setup-launched app to finish import', () => existsSync(receiptPath) && !existsSync(store.path))
  const receipt = await read(receiptPath)
  assert.equal(receipt.schemaVersion, 2)
  assert.equal(receipt.state, 'imported')
  assert.equal(receipt.intentId, id)
  assert.equal(receipt.distribution, distribution)
  assert.equal(receipt.sourceVersion, from)
  assert.equal(receipt.sourceRoot, source)
  const desktop = await read(join(installed, desktopFile))
  assert.equal(desktop.productVersion, version)
  assert.equal(desktop.dataLayout, 'installed')
  assert.equal((await read(join(installed, 'resources/product/assembly.json'))).runtimeLayout, 'asar-dsh')
  await assert.rejects(readFile(join(installed, 'resources/product/d/package.json')), {code:'ENOENT'})
  assert.equal(desktop.distribution, distribution)
  await data.unchanged()
  await data.imported(receipt)
  assert.deepEqual(await read(config), userSettings)
  record('import-verified', {workspaceMoved: true, sessionV4Remapped: true})
  const shortcuts = await checkShortcuts()
  // After import there is no pending intent to probe. Open the actual old
  // portable executable and require it to start a fresh installed process.
  const log = join(target, 'data', distribution + '-electron', 'logs/desktop-start.json')
  const first = await acceptLaunch(log, version, null, true)
  record('installed-first-start', {shortcuts})
  execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $filter = "ProcessName='EduWork-Electron.exe' OR ProcessName='EduWork-Updater.exe'"
    foreach ($type in 'Start', 'Stop') {
      $query = 'SELECT * FROM Win32_Process' + $type + "Trace WHERE $filter"
      Register-CimIndicationEvent -Query $query -SourceIdentifier $type | Out-Null
    }
    Invoke-Item -LiteralPath $env:QA_PORTABLE
    for ($i=0; $i -lt 30; $i++) {
      Start-Sleep -Milliseconds 500
      foreach ($event in Get-Event) {
        $row = $event.SourceEventArgs.NewEvent
        Write-Output "$($event.SourceIdentifier) $($row.ProcessName) pid=$($row.ProcessID) parent=$($row.ParentProcessID) exit=$($row.ExitStatus)"
        Remove-Event -EventIdentifier $event.EventIdentifier
      }
    }
    Get-CimInstance Win32_Process -Filter "Name='EduWork-Electron.exe' OR Name='EduWork-Updater.exe'" |
      Where-Object { $_.CommandLine -notmatch '--type=' } |
      Select-Object ProcessId,ParentProcessId,ExecutablePath
  `], {cwd: source, env: {...process.env, QA_PORTABLE: join(source, exe)}, windowsHide: true, stdio: 'inherit'})
  await acceptLaunch(log, version, first, false)
  await data.imported(receipt)
  record('old-entry-redirected', {shortcuts})

  // A new intent must not overwrite an occupied installation, even if the
  // source path is the same. Dismiss the warning and verify both data roots.
  const marker = join(target, 'workspaces', 'installed-only.txt')
  await writeFile(marker, id, {flag: 'wx'})
  const before = await readFile(log)
  const retry = await store.write({sourceRoot: source, sourceVersion: from, installerVersion: version})
  const application = join(installed, exe)
  // The conflict prompt is the first window. A hidden shell launch would
  // suppress precisely the dialog this isolated UI test must interact with.
  const child = spawn(application, [], {cwd: installed, stdio: 'ignore'})
  const exited = once(child, 'exit')
  execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', dialog, '-Action', 'conflict',
    '-Installer', application, '-ExpectedPid', String(child.pid)],
  {stdio: 'inherit', windowsHide: true, timeout: 120_000})
  await waitFor('application to exit on conflict', () => child.exitCode !== null)
  assert.equal((await exited)[0], 0)
  assert.equal(store.read().id, retry.id)
  assert.deepEqual(await read(receiptPath), receipt)
  assert.equal(await readFile(marker, 'utf8'), id)
  assert(before.equals(await readFile(log)), 'Conflict entered the workbench')
  await data.imported(receipt)
  assert.deepEqual(await read(config), userSettings)
  const result = {from, version, cancelled: true, imported: receipt.files, originalPreserved: true,
    workspaceMoved: true, sessionV4Remapped: true, attachmentAndProfilePreserved: true, oldEntryRedirected: true,
    conflictProtected: true, shortcuts}
  record('migration-verified', result)
  return result
}
