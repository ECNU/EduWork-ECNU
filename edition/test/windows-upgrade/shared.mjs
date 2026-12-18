import assert from 'node:assert/strict'
import {access, mkdir, readdir} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {join} from 'node:path'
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
export async function seedHistory(app, home, workspace, id = 'session-legacy-upgrade') {
  const require = createRequire(join(app, 'resources/product/d/package.json'))
  const load = name => import(pathToFileURL(require.resolve('@deepseek-ai/' + name)))
  const {Context} = await load('cordis')
  const {default: Sessions} = await load('dsh-session')
  const jsonl = await load('dsh-session-persistence-jsonl')
  const ctx = new Context(), sessions = join(home, 'sessions')
  try {
    await ctx.plugin(Sessions)
    await ctx.plugin(jsonl.default ?? jsonl, {root: sessions, compression: 'zstd'})
    const session = ctx.sessions.create(id, {meta: {cwd: workspace, agentPreset: 'standard'}})
    session.append('session/title', {title: 'Upgrade history', messageSeqs: [], source: {kind: 'user'}})
    const handle = await ctx.sessionPersistence.create(session.header)
    try {
      await handle.append(session.snapshotEvents())
      await handle.flush()
    } finally { await handle.close() }
  } finally { await ctx.fiber.dispose() }
  const files = (await readdir(sessions, {recursive: true})).filter(p => p.endsWith(join(id, 'session.v4.jsonl.zstd')))
  assert.equal(files.length, 1)
  return join(sessions, files[0])
}
