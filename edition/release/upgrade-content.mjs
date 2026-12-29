// Compiled into the school's Electron entry only. The core owns signature,
// revision, conflict, pending/trial, Host readiness and rollback decisions.
import { readFile as readSchoolLog } from 'node:fs/promises'
import { join as schoolPath } from 'node:path'

async function isSchoolUpgrade({ logs, version, compare, launch }) {
  // An Electron updater health handshake is also used on ordinary portable
  // upgrades. Legacy imports have different data ownership and must not opt in.
  if (launch && launch.kind !== 'electron-update-v1') return false
  try {
    const previous = JSON.parse(await readSchoolLog(schoolPath(logs, 'desktop-start.json'), 'utf8'))
    return previous.shell === 'electron' && compare(version, previous.productVersion) > 0
  } catch (error) {
    return error.code === 'ENOENT' && launch?.kind === 'electron-update-v1' && launch.version === version
  }
}

export async function prepareSchoolContent(manager, publisher, options, context) {
  const { trusted, customConfig, prepare } = context
  const source = publisher?.source
  if (customConfig || !publisher?.hasBaseline || publisher.requiresConfiguration ||
      !manager.skillsFeed || !trusted?.skillsBaseURL ||
      !['publisher', 'publicKey', 'baseURL', 'skillsBaseURL'].every(key => source?.[key] === trusted[key]) ||
      !await isSchoolUpgrade(context)) return prepare(manager, publisher, options)

  const feeds = [manager.configurationFeed]
  // On first enrollment the core already attempts the Skills bootstrap.
  if (!manager.skillsBlocked && !publisher.adoptingSkills) feeds.push(manager.skillsFeed)
  const signal = AbortSignal.timeout(4000)
  const checks = new Map()
  await Promise.all(feeds.map(async feed => {
    if (!feed.snapshot().enabled || options.cancelled()) return
    if (feed.state.pending) {
      checks.set(feed, { state: 'ready' })
      return
    }
    let result = await feed.check({ signal })
    if (result.state === 'available' && !signal.aborted && !options.cancelled())
      result = await feed.download({ signal })
    checks.set(feed, { state: result.state, message: result.message })
  }))
  context.check()
  const content = await prepare(manager, publisher, options)
  // A download staged and applied within this same start needs no restart.
  // Keep any newer message (e.g. preserved local edits) from prepare().
  for (const [feed, result] of checks) {
    if (feed.view.state !== 'current') continue
    const staleCache = feed.view.message === '缓存内容不可用，已恢复软件内置内容'
    if (result.state === 'ready' && feed.state.trial) {
      if (staleCache || feed.view.message === result.message) feed.view.message = ''
    } else if (['error', 'requires_software', 'available'].includes(result.state) && !feed.state.trial) {
      feed.view.state = result.state
      if (staleCache && result.message) feed.view.message = result.message
    }
  }
  return content
}
