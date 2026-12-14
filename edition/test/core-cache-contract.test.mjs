import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

const coreRoot = process.env.EDUWORK_CORE_ROOT
test('desktop and Web npm caches track both outputs of the pinned core', { skip: !coreRoot }, async () => {
  const { computeCiCacheKeys } = await import(pathToFileURL(resolve(coreRoot, 'scripts/ci-cache-keys.mjs')))
  const keys = await computeCiCacheKeys({ coreRoot, os: 'Windows', arch: 'X64' })
  const workflows = ['development-windows.yml', 'validate-local-web.yml']
  const names = await Promise.all(workflows.map(async file => {
    const source = await readFile(new URL('../../.github/workflows/' + file, import.meta.url), 'utf8')
    const npm = source.split('\n').filter(line => /^\s+key: .*steps\.cache-keys\.outputs\.\w*npm\w*/.test(line))
    assert.equal(npm.length, 2, file)
    const resolved = npm.map(line => line.trim().replace(/\$\{\{ steps\.cache-keys\.outputs\.(\w+) \}\}/g, (_, key) => {
      assert.ok(keys[key], file + ' references missing cache output ' + key)
      return keys[key]
    }))
    assert.equal(resolved[0], resolved[1], file)
    for (const key of [keys.npm_runtime_key, keys.dsh_source_npm_key]) assert.ok(key && resolved[0].includes(key), file)
    for (const [, key] of source.matchAll(/steps\.cache-keys\.outputs\.(\w*npm\w+)/g)) assert.ok(keys[key], key)
    return resolved[0]
  }))
  assert.notEqual(names[0], names[1], 'Web jobs must never write the desktop cache')
})
