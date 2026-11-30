import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import { join, delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'
const runtime = process.env.EDUWORK_TEST_RUNTIME, dependencies = process.env.EDUWORK_UI_TEST_DEPS?.split(delimiter), output = process.env.EDUWORK_TEST_OUTPUT
if (!runtime || !dependencies?.length || !output) throw Error('Set pinned Runtime, UI test dependencies and evidence output')
const { build } = createRequire(join(runtime, 'package.json'))('esbuild'), { chromium } = createRequire(join(dependencies[0], '../package.json'))('playwright-core')
const primitiveSource = [...['Button', 'Tooltip'].map(n => `export {${n}} from '@deepseek-ai/dsh-client-ui-primitives/src/${n}.tsx'`), "export { MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives/src/Menu.tsx'", "export * from '@deepseek-ai/dsh-client-ui-primitives/src/icons/index.tsx'"].join('\n')
const bundle = await build({ entryPoints: [fileURLToPath(new URL('./browser-fixture.tsx', import.meta.url))], bundle: true, write: false, outfile: 'fixture.js', format: 'iife', platform: 'browser', jsx: 'automatic', nodePaths: dependencies,
  plugins: [{ name: 'official-primitives', setup(builder) { builder.onResolve({ filter: /^@deepseek-ai\/dsh-client-ui-primitives$/ }, () => ({ path: 'primitives', namespace: 'official' })); builder.onLoad({ filter: /.*/, namespace: 'official' }, () => ({ contents: primitiveSource, resolveDir: runtime, loader: 'js' })) } }],
})
const themeRoot = join(runtime, 'node_modules/@deepseek-ai/dsh-web-frontend/dist/assets'), styleRoot = join(runtime, 'node_modules/@deepseek-ai/dsh-client-ui-theme/src/styles')
const theme = (await Promise.all([...(await readdir(themeRoot)).filter(n => n.endsWith('.css')).map(n => join(themeRoot, n)), ...['base.css','corner-shape.css','design-platform.css','focus.css','scrollbar.css'].map(n => join(styleRoot, n))].map(p => readFile(p, 'utf8')))).join('\n')
const assets = new Map(bundle.outputFiles.map(file => ['/' + file.path.split(/[\\/]/).at(-1), file.contents])); assets.set('/theme.css', theme)
const server = createServer((request, response) => { const path = new URL(request.url, 'http://localhost').pathname; response.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html;charset=utf-8'); response.end(assets.get(path) ?? '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;font-family:system-ui;color:#292422;background:#fffdfb}#root{height:100vh;display:flex}.fixture-sidebar{width:240px;padding:24px;background:#f8f3ef;box-sizing:border-box;flex:none}.fixture-sidebar p{font-size:13px;line-height:2}.fixture-main{display:flex;flex-direction:column;flex:1;min-width:0;--dsw-alias-bg-base:#fffdfb;--dsw-alias-label-primary:#292422;--dsw-alias-label-secondary:#81756e;--dsw-alias-border-l3:#ede2db}</style><div id="root"></div><script src="/fixture.js"></script></html>') })
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true }), page = await browser.newPage({ viewport: { width: 1280, height: 820 } }), errors = [], checks = []
page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(8000)
try {
  await page.goto(`http://127.0.0.1:${server.address().port}`)
  await page.getByText('请从左下角学校账号更新授权', { exact: false }).waitFor()
  assert.equal(await page.getByRole('complementary', { name: 'ChatECNU 公告' }).count(), 0); checks.push('no announcement reserves no space')
  await page.evaluate(() => window.fixture.notices()); await page.getByText('共 2 条').click()
  await page.getByText('正文中的 <script>', { exact: false }).waitFor(); checks.push('multiple notices expand and HTML remains inert text')
  await page.screenshot({ path: join(output, 'announcements.png'), animations: 'disabled' })
  await page.getByRole('button', { name: '关闭这条公告' }).first().click()
  await page.reload(); await page.getByText('请从左下角学校账号更新授权', { exact: false }).waitFor(); await page.evaluate(() => window.fixture.notices())
  assert.equal(await page.getByText('平台将于今晚进行维护，请提前保存工作。', { exact: true }).count(), 0); checks.push('dismissal survives reload')
  await page.evaluate(() => window.fixture.update()); await page.getByText('更新后的公告正文', { exact: true }).waitFor(); checks.push('changed notice can reappear')
  await page.evaluate(() => window.fixture.expire()); await page.getByText('这条公告即将到期', { exact: true }).waitFor(); await page.getByText('这条公告即将到期', { exact: true }).waitFor({ state: 'detached' }); checks.push('expires without server refresh')
  await page.setViewportSize({ width: 780, height: 680 }); await page.evaluate(() => window.fixture.notices()); await page.screenshot({ path: join(output, 'narrow.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); checks.push('narrow layout has no horizontal overflow')
  assert.equal(await page.getByRole('button', { name: '关闭工作台', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '重新打开', exact: true }).count(), 0)
  assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.method === 'platformOpen').length), 1); checks.push('authorization failure does not trigger automatic retries or duplicate controls')
  await page.goto(`http://127.0.0.1:${server.address().port}/?recovery`)
  await page.getByText('正在恢复连接…', { exact: true }).waitFor()
  await page.waitForFunction(() => window.fixture.calls.filter(c => c.method === 'platformOpen').length === 2)
  await page.locator('.ecnu-workbench-state').waitFor({ state: 'detached' }); checks.push('transient failure recovers automatically without a user click')
  assert.equal(await page.getByLabel('流程图实验室内容', { exact: true }).count(), 1); checks.push('unknown Studio uses the server-provided title')
  const catalogChecks = await page.evaluate(async () => {
    let mode = 'list', published = [], requested = [], authLease = 'synthetic', release
    const env = new EventTarget()
    const api = async (method, input) => {
      requested.push(method)
      if (method === 'platformState') return { state: 'available', lease: authLease, applications: [] }
      if (method === 'platformAnnouncements') throw Error('unrelated announcement failure')
      if (mode === 'delayed') return new Promise(r => { release = r })
      if (mode === 'error') throw Error('temporary directory failure')
      return { state: 'available', applications: mode === 'empty' ? [] : [{ target: 'future-studio', title: '未来工作台', description: '' }] }
    }
    const store = window.fixture.createPlatformStore(api, env)
    await store.refresh()
    if (store.getSnapshot().applications[0]?.target !== 'future-studio') throw Error('Directory must load independently of announcements')
    const snapshots = [], off = store.subscribe(() => snapshots.push(store.getSnapshot()))
    store.reconcileIdentity()
    if (store.getSnapshot().applications[0]?.target !== 'future-studio') throw Error('Normal credential rotation must not unregister an active Studio')
    await store.refresh()
    if (snapshots.some(state => !state.applications.length)) throw Error('Same-account renewal removed the catalog')
    off()
    mode = 'error'; await store.refresh(true)
    if (store.getSnapshot().applications.length !== 1 || store.getSnapshot().catalogState !== 'unavailable') throw Error('Transient error must preserve current account snapshot')
    mode = 'empty'; await store.refresh(true)
    if (store.getSnapshot().applications.length !== 0) throw Error('Empty success must replace old entries')
    mode = 'delayed'; const old = store.refresh(true)
    await new Promise(r => setTimeout(r, 0)); mode = 'empty'; authLease = 'other-account'; store.reconcileIdentity()
    release({ state: 'available', applications: [{ target: 'previous-user', title: 'Previous', description: '' }] }); await old
    await new Promise(r => setTimeout(r, 0))
    if (store.getSnapshot().applications.length) throw Error('Account switch leaked previous directory')
    store.dispose()
    return ['directory refresh independent of announcements', 'same-account credential rotation preserves Studio registrations', 'failed fetch preserves memory snapshot; successful empty replaces it', 'account switch discards late directory response']
  })
  checks.push(...catalogChecks)
  assert.deepEqual(errors, []); await writeFile(join(output, 'result.json'), JSON.stringify({ checks, errors }, null, 2)); console.log(JSON.stringify({ checks, errors }))
} catch (error) { console.log(JSON.stringify({ errors, body: await page.locator('body').innerText() })); await page.screenshot({ path: join(output, 'failure.png') }); throw error }
finally { await browser.close(); await new Promise(resolve => server.close(resolve)) }
