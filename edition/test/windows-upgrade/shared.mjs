import assert from 'node:assert/strict'
import {access, mkdir, readdir} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {dirname, join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {run} from '../../release/windows-signing/util.mjs'

export const userSettings = {schemaVersion: 1, desktop: {closeAction: 'exit'}, updates: {provider: 'disabled'},
  organizations: [{schemaVersion: 'dsh-oidc/v1alpha1', id: 'ci-example', displayName: 'CI example',
    oidc: {issuer: 'https://identity.example.test', clientId: 'synthetic-ci-client', scopes: ['openid', 'profile']}}]}

// Only extract a previously hash-checked school release on a disposable runner.
// Use 7-Zip here: the Windows system tar is sensitive to non-ANSI resource names.
export async function unzip(archive, dest) {
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
  await mkdir(dest, {recursive: true})
  assert.deepEqual(await readdir(dest), [])
  await run('7z.exe', ['x', '-y', '-bso0', '-bsp0', '-o' + dest, archive])
  const app = join(dest, 'EduWork-ECNU')
  await access(join(app, 'EduWork-Electron.exe'))
  return app
}

// Write a real v4 log using the old package's own persistence plugin.
export async function seedHistory(app, home, workspace, id = 'session-legacy-upgrade', packed = false) {
  if (packed) {
    // Only the old installed Electron can resolve the modules inside its own ASAR.
    assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
    assert(!process.env.GITHUB_TOKEN && !process.env.GH_TOKEN)
    const env = {...process.env, ELECTRON_RUN_AS_NODE: '1'}
    delete env.ELECTRON_NO_ASAR
    await run(join(app, 'EduWork-Electron.exe'), [import.meta.filename, 'seed-installed', home, workspace, id], {env})
  } else {
    await writeHistory(join(app, 'resources/product/d'), home, workspace, id)
  }
  const sessions = join(home, 'sessions')
  const files = (await readdir(sessions, {recursive: true})).filter(p => p.endsWith(join(id, 'session.v4.jsonl.zstd')))
  assert.equal(files.length, 1)
  return join(sessions, files[0])
}

async function writeHistory(runtimeRoot, home, workspace, id) {
  const require = createRequire(join(runtimeRoot, 'package.json'))
  const load = name => import(pathToFileURL(require.resolve('@deepseek-ai/' + name)))
  const {Context} = await load('cordis')
  const runtime = await load('dsh-session')
  const jsonl = await load('dsh-session-persistence-jsonl')
  const ctx = new Context(), sessions = join(home, 'sessions')
  try {
    if (runtime.default) await ctx.plugin(runtime.default)
    await ctx.plugin(jsonl.default ?? jsonl, {root: sessions, compression: 'zstd'})
    const title = {title: 'Upgrade history', messageSeqs: [], source: {kind: 'user'}}
    let header, events
    if (runtime.default) {
      const session = ctx.sessions.create(id, {meta: {cwd: workspace, agentPreset: 'standard'}})
      session.append('session/title', title)
      header = session.header
      events = session.snapshotEvents()
    } else {
      // rc.5 exports definitions and log validation. Retain the old persistence path for 0.4 clients.
      const time = Date.now()
      header = {version: runtime.SESSION_FORMAT_VERSION, id, createdAt: time, cwd: workspace, isSeeded: false, delegationDepth: 0}
      events = [{type: 'session/title', seq: 0, time, data: title}]
      runtime.checkSessionLog(id, header, events, undefined, 'snapshot')
    }
    const handle = await ctx.sessionPersistence.create(header)
    try {
      await handle.append(events)
      await handle.flush()
    } finally { await handle.close() }
  } finally { await ctx.fiber.dispose() }
}

if (process.argv[1] === import.meta.filename) {
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
  assert(process.versions.electron && process.env.ELECTRON_RUN_AS_NODE === '1')
  const [mode, home, workspace, id] = process.argv.slice(2)
  assert.equal(mode, 'seed-installed')
  assert.equal(id, 'session-installed-upgrade')
  await writeHistory(join(dirname(process.execPath), 'resources/product/app.asar/dsh'), home, workspace, id)
}
