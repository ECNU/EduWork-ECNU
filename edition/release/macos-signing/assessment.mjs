import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'

const run = promisify(execFile)

// Never publish raw unified logs, tool output, or paths outside the sealed app.
export function findings(text, entries) {
  const paths = new Set()
  const categories = new Set()
  for (const line of text.split('\n')) {
    if (!/resource|seal|signature|symlink|invalid|missing|denied|reject|untrusted|modified|notariz|errSec|failed|error/i.test(line)) continue
    for (const label of ['symlink','permission denied','too many open files','unsealed','quarantine','nested code','ticket','resource missing','resource modified','resource added']) {
      if (line.toLowerCase().includes(label) && categories.size < 15) categories.add(label)
    }
    for (const code of line.match(/\b(?:errSec[A-Za-z]{1,48}|670\d\d|EACCES|ENOENT|EPERM|EMFILE)\b/g) ?? []) {
      if (categories.size < 15) categories.add(code)
    }
    // Return only known, exact relative filenames.
    const start = line.indexOf('Contents/')
    if (start < 0 || paths.size >= 20) continue
    const path = line.slice(start, start + 1024)
    for (let i = path.length; i > 0; i--) {
      if ((i === path.length || /[\s'"):>,\]]/.test(path[i])) && Object.hasOwn(entries, path.slice(0, i))) {
        paths.add(path.slice(0, i))
        break
      }
    }
  }
  return {paths:[...paths], categories:[...categories]}
}

async function probe(tool, args, entries) {
  let result, status = 0
  try {
    result = await run(tool, args, {maxBuffer:4*1024*1024, timeout:120000, env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin'}})
  } catch (error) {
    status = Number.isInteger(error.code) ? error.code : 'unavailable'
    result = error
  }
  return {status, ...findings([result.stdout, result.stderr].join('\n'), entries)}
}

export async function assessArchive({app, extracted, command, save, inspect=probe}) {
  const {entries, bundles} = extracted
  try {
    await command('Assess final application','/usr/sbin/spctl',['--assess','--type','execute','--verbose=4',app])
  } catch (failure) {
    // These checks only diagnose a rejection. Even a passing second tool
    // must never turn the original Gatekeeper failure into a release.
    try {
      const logs = await inspect('/usr/bin/log', ['show','--last','5m','--style','compact','--info','--predicate',
        '(process == "syspolicyd" OR process == "spctl") AND (eventMessage CONTAINS "EduWork-ECNU.app" OR eventMessage CONTAINS "Contents/")'], entries)
      const distribution = await inspect('/usr/bin/syspolicy_check',['distribution',app],entries)
      const checks = []
      for (const name of ['', ...bundles]) {
        const result = await inspect('/usr/bin/codesign',['--verify','--deep','--strict','--verbose=4',join(app,name)],entries)
        if (result.status !== 0) checks.push({bundle:name || '.', ...result})
      }
      await save({logs,distribution,bundleCount:1+bundles.length,failedChecks:checks})
    } catch {
      console.warn('Could not record assessment diagnostics')
    }
    throw failure
  }
}
