import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

// The desktop smoke check is unattended. Exercise the fresh-start branch
// in the disposable candidate workspace, never in the per-user installation.
export async function prepareInstalledProfile({ core, app, output }) {
  const load = name => import(pathToFileURL(join(core, 'dsh-electron/src', name)))
  const { desktopPaths } = await load('desktop-paths.mjs')
  const { firstRunPending, firstRunPendingSync, resolveFirstRunData } = await load('first-run.mjs')
  const appRoot = join(app, 'resources/app')
  const settings = JSON.parse(await readFile(join(appRoot, 'eduwork.desktop.json'), 'utf8'))
  assert.equal(settings.dataLayout, 'installed')
  assert.equal(settings.distribution, 'eduwork-chatecnu')
  const testRoot = join(output, 'data')
  const paths = desktopPaths({ appRoot, settings, testRoot, platform: 'win32' })
  assert.equal(paths.userRoot, testRoot)
  const pending = { platform: 'win32', userRoot: testRoot, dataLayout: settings.dataLayout }
  await mkdir(testRoot)
  assert(firstRunPendingSync(pending))
  assert(await firstRunPending(pending))
  const result = await resolveFirstRunData({
    choose: async () => 'fresh',
    createTarget: () => mkdir(paths.userData, { recursive: true }),
  })
  assert.equal(result.action, 'fresh')
  assert.equal(firstRunPendingSync(pending), false)
  assert.equal(await firstRunPending(pending), false)
  // For installed profiles the test root and Chromium's parent differ.
  return dirname(paths.userData)
}
