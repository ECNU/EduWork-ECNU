// Real RC5 registry/renderer + generated school bundles. Browser state is disposable.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { readFile, mkdir, writeFile, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const here = dirname(fileURLToPath(import.meta.url))
const runtime = process.env.EDUWORK_TEST_RUNTIME, tools = process.env.EDUWORK_UI_TEST_TOOLS, output = process.env.EDUWORK_TEST_OUTPUT
if (!runtime || !tools || !output) throw Error('Set EDUWORK_TEST_RUNTIME, EDUWORK_UI_TEST_TOOLS and EDUWORK_TEST_OUTPUT to isolated paths')
const require = createRequire(join(resolve(tools), 'package.json'))
const { build } = require('esbuild'), { chromium } = require('playwright-core')
const dependencies = join(resolve(runtime), 'node_modules')
// Use the real primitives imported by these owners without pulling unrelated
// Markdown/code-highlight clients and their lazy language payloads into this test.
const primitiveRoot = join(dependencies, '@deepseek-ai/dsh-client-ui-primitives/src/client')
const primitiveIndex = await readFile(join(primitiveRoot, 'index.ts'), 'utf8')
const primitivePaths = new Map()
for (const match of primitiveIndex.matchAll(/export\s*\{([^}]+)\}\s*from\s*'([^']+)'/gu)) {
  for (const item of match[1].split(',')) {
    const name = item.trim()
    if (name && !name.startsWith('type ')) primitivePaths.set(name, match[2])
  }
}
const primitiveNames = new Set()
for (const owner of ['layout', 'workspace', 'sidebar']) {
  const root = join(dependencies, '@deepseek-ai/dsh-client-ui-' + owner, 'src/client')
  for (const name of await readdir(root, { recursive: true })) {
    if (!/\.tsx?$/u.test(name)) continue
    const source = await readFile(join(root, name), 'utf8')
    for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*'@deepseek-ai\/dsh-client-ui-primitives(?:\/client)?'/gu)) {
      for (const item of match[1].split(',')) {
        const imported = item.trim().split(/\s+as\s+/u)[0]
        if (imported && !imported.startsWith('type ')) primitiveNames.add(imported)
      }
    }
  }
}
const primitiveExports = [...primitiveNames].map(name => {
  const path = primitivePaths.get(name) ?? (name.startsWith('Icon') ? './icons/index.tsx' : undefined)
  if (!path) throw Error('Unknown official primitive: ' + name)
  return `export { ${name} } from ${JSON.stringify(join(primitiveRoot, path))}`
}).join('\n')
for (const name of ['renderer', 'layout', 'workspace', 'sidebar']) {
  const manifest = JSON.parse(await readFile(join(dependencies, '@deepseek-ai/dsh-client-ui-' + name, 'package.json'), 'utf8'))
  assert.equal(manifest.version, '0.3.0-rc.5')
}
const bundle = await build({ entryPoints: [join(here, 'browser-fixture.tsx')], bundle: true, write: false,
  outfile: join(resolve(output), 'fixture.js'), format: 'iife', platform: 'browser', target: 'es2022', jsx: 'automatic',
  nodePaths: [join(resolve(tools), 'node_modules'), dependencies], loader: { '.css': 'local-css', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl', '.svg': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"development"', 'process.env.DSH_CLIENT_TITLE': '"Synthetic EduWork"',
    'process.env.DSH_CLIENT_VERSION': '"0.3.0-rc.5"', 'process.env.DSH_CLIENT_COMMIT_HASH': '"synthetic"', 'process.env.DSH_CLIENT_GIT_DIRTY': '"false"' },
  plugins: [{ name: 'official-owner-primitives', setup(builder) {
    builder.onResolve({ filter: /^(react|react-dom)(\/|$)/ }, ({ path }) => ({ path: require.resolve(path) }))
    builder.onResolve({ filter: /^@deepseek-ai\/dsh-client-ui-slots\/client$/ }, () => ({ path: join(dependencies, '@deepseek-ai/dsh-client-ui-slots/src/client/index.ts') }))
    builder.onResolve({ filter: /^@deepseek-ai\/dsh-client-ui-primitives(\/client)?$/ }, () => ({ path: 'primitives', namespace: 'official-owner-primitives' }))
    builder.onLoad({ filter: /.*/, namespace: 'official-owner-primitives' }, () => ({ contents: primitiveExports, resolveDir: primitiveRoot, loader: 'js' }))
  } }],
})
const assets = new Map(bundle.outputFiles.map(file => ['/' + file.path.split(/[\\/]/u).at(-1), file.contents]))
const adapterSHA256 = {}
for (const name of ['layout', 'workspace']) {
  const bytes = await readFile(join(here, '../../../plugins/ecnu-ui-' + name, 'lib/client.js'))
  adapterSHA256[name] = createHash('sha256').update(bytes).digest('hex')
  assets.set('/' + name + '.js', bytes)
}
const themeRoot = join(dependencies, '@deepseek-ai/dsh-client-ui-theme/src/styles')
const theme = (await Promise.all(['base.css', 'corner-shape.css', 'design-platform.css', 'focus.css', 'scrollbar.css'].map(name => readFile(join(themeRoot, name), 'utf8')))).join('\n')
assets.set('/theme.css', theme)
const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/fixture.css"><style>html,body,#root{height:100%;margin:0}body{font:14px system-ui;background:#fff;color:#222}#root{height:100vh}main{padding:24px}aside[data-testid]{padding:12px;background:#fff8d7}[data-testid="cloud-content"]{padding:12px}[data-testid="workspace-binding"]{font-size:10px;white-space:nowrap}</style></head><body><div id="root"></div><script src="/fixture.js"></script><script src="/layout.js"></script><script src="/workspace.js"></script><script>fixture.start().catch(error=>{window.fixtureError=error.stack;console.error(error)})</script></body></html>'
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://127.0.0.1').pathname
  response.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html;charset=utf-8')
  response.end(assets.get(path) ?? html)
})
await mkdir(output, { recursive: true })
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const browser = await chromium.launch({ channel: process.env.EDUWORK_TEST_BROWSER ?? 'msedge', headless: true })
const context = await browser.newContext({ viewport: { width: 1280, height: 820 } }), page = await context.newPage()
const errors = [], checks = [], measurements = {}
page.on('pageerror', error => errors.push(error.stack ?? error.message))
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
page.setDefaultTimeout(10000)
const counts = { root: 1, sidebar: 1, 'sidebar.workspaces': 1, 'main.top': 1, 'sidebar.workspaces.content': 1, 'sidebar.workspaces.group.actions': 1 }
const verify = async () => {
  await page.getByTestId('announcement').waitFor()
  await page.getByTestId('workspace-binding').waitFor()
  assert.equal(await page.getByTestId('announcement').count(), 1)
  assert.equal(await page.getByTestId('workspace-wrapper').count(), 1)
  assert.equal(await page.getByTestId('cloud-content').count(), 1)
  assert.equal(await page.getByTestId('workspace-binding').getAttribute('data-workspace'), 'synthetic-workspace')
  assert.deepEqual(await page.evaluate(() => window.fixture.counts()), counts)
}
try {
  await page.goto(`http://127.0.0.1:${server.address().port}`)
  await page.waitForFunction(() => window.fixture?.ready || window.fixtureError)
  assert.equal(await page.evaluate(() => window.fixtureError), undefined)
  await verify()
  await page.getByTestId('original-main').waitFor()
  await page.getByText('Local workspace', { exact: true }).waitFor()
  await page.getByText('Local conversation', { exact: true }).waitFor()
  checks.push('generated adapters run through the official RC5 SlotRegistry and React renderer; all three extension slots render once')
  const position = await page.evaluate(() => {
    const notice = document.querySelector('[data-testid="announcement"]').getBoundingClientRect(), main = document.querySelector('[data-testid="original-main"]').getBoundingClientRect()
    return { noticeBottom: notice.bottom, mainTop: main.top }
  })
  assert.ok(position.noticeBottom <= position.mainTop + 1)
  await page.getByRole('treeitem').filter({ hasText: 'Local workspace' }).click()
  await page.getByText('Local conversation', { exact: true }).waitFor({ state: 'hidden' })
  await page.getByRole('treeitem').filter({ hasText: 'Local workspace' }).click()
  await page.getByText('Local conversation', { exact: true }).waitFor()
  checks.push('original layout main panel and official sidebar workspace/session rows remain usable; group collapse/expand works')
  await page.evaluate(() => window.fixture.selectPanel('synthetic-other'))
  await page.getByTestId('other-main').waitFor(); await verify()
  await page.evaluate(() => window.fixture.selectPanel(null))
  await page.getByTestId('original-main').waitFor()
  checks.push('main.top survives original panel selection without replacing conversation or sidebar')
  await page.evaluate(() => window.fixture.removeSchool())
  await page.getByTestId('announcement').waitFor({ state: 'detached' })
  await page.getByTestId('workspace-wrapper').waitFor({ state: 'detached' })
  await page.getByText('Local conversation', { exact: true }).waitFor()
  assert.equal(await page.getByTestId('workspace-binding').count(), 0)
  await page.evaluate(() => window.fixture.addSchool()); await verify()
  checks.push('removing school contributions restores original HOC children; reinstallation does not duplicate entries')
  for (let n = 0; n < 2; n++) {
    const unloaded = await page.evaluate(() => window.fixture.cycleWorkspace())
    assert.equal(unloaded['sidebar.workspaces'], 0)
    assert.equal(unloaded['sidebar.workspaces.content'], 0)
    assert.equal(unloaded['sidebar.workspaces.group.actions'], 0)
    await verify()
  }
  checks.push('workspace owner teardown/reinstallation retracts and restores declarations and contributions exactly once')
  const unloadedLayout = await page.evaluate(() => window.fixture.cycleLayout())
  assert.equal(unloadedLayout.root, 0)
  assert.equal(unloadedLayout.sidebar, 0)
  assert.equal(unloadedLayout['sidebar.workspaces'], 0)
  await verify()
  await page.getByTestId('original-main').waitFor()
  checks.push('layout owner teardown cascades through real Cordis inject dependencies and reactivation restores one frame/sidebar/workspace')
  const scroll = await page.evaluate(() => {
    const outer = document.querySelector('[data-sidebar-scrollport]'), wrapper = document.querySelector('[data-testid="workspace-wrapper"]')
    const inner = wrapper.querySelector('[class*="listArea"]')
    if (!outer || !inner) throw Error('Official sidebar scrollport or workspace list area missing')
    return { outerHeight: outer.clientHeight, outerContent: outer.scrollHeight, outerOverflow: getComputedStyle(outer).overflowY,
      innerOverflow: getComputedStyle(inner).overflowY, outerMode: wrapper.getAttribute('data-sidebar-workspace-flow') }
  })
  measurements.wideScroll = scroll
  assert.equal(scroll.outerMode, 'outer')
  assert.ok(scroll.outerHeight > 0 && scroll.outerContent > scroll.outerHeight + 400)
  assert.match(scroll.outerOverflow, /^(auto|scroll)$/u)
  assert.equal(scroll.innerOverflow, 'visible')
  await page.evaluate(() => { const outer = document.querySelector('[data-sidebar-scrollport]'); outer.scrollTop = outer.scrollHeight })
  await page.getByText('Synthetic cloud item 40', { exact: true }).waitFor()
  const scrolled = await page.evaluate(() => {
    const outer = document.querySelector('[data-sidebar-scrollport]'), inner = document.querySelector('[data-testid="workspace-wrapper"] [class*="listArea"]')
    const end = document.querySelector('[data-testid="cloud-content"]').lastElementChild.getBoundingClientRect(), bounds = outer.getBoundingClientRect()
    return { outerTop: outer.scrollTop, innerTop: inner.scrollTop, documentTop: document.scrollingElement.scrollTop, lastVisible: end.top >= bounds.top && end.bottom <= bounds.bottom + 1 }
  })
  measurements.scrolled = scrolled
  assert.ok(scrolled.outerTop > 400)
  assert.equal(scrolled.innerTop, 0)
  assert.equal(scrolled.documentTop, 0)
  assert.equal(scrolled.lastVisible, true)
  await page.screenshot({ path: join(output, 'slots-scrolled.png'), animations: 'disabled' })
  await page.evaluate(() => { document.querySelector('[data-sidebar-scrollport]').scrollTop = 0 })
  checks.push('overflowing cloud entries share the official outer scrollport; the original workspace list is not a second scroll container')
  await page.screenshot({ path: join(output, 'slots-wide.png'), animations: 'disabled' })
  await page.evaluate(() => window.fixture.toggleSidebar())
  await page.waitForFunction(() => document.querySelector('[data-testid="workspace-wrapper"]')?.getAttribute('data-wide') === 'false')
  assert.equal(await page.locator('[data-sidebar-workspace-flow="outer"]').count(), 0)
  assert.equal(await page.getByTestId('cloud-content').count(), 0)
  await page.screenshot({ path: join(output, 'slots-collapsed.png'), animations: 'disabled' })
  await page.evaluate(() => window.fixture.toggleSidebar())
  await page.waitForFunction(() => document.querySelector('[data-testid="workspace-wrapper"]')?.getAttribute('data-wide') === 'true')
  await verify()
  checks.push('collapsed sidebar removes the outer-flow marker and cloud rows; reopening restores one workspace and cloud wrapper')
  await page.setViewportSize({ width: 780, height: 680 })
  await page.getByTestId('announcement').waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.screenshot({ path: join(output, 'slots-narrow.png'), animations: 'disabled' })
  checks.push('narrow original frame keeps the announcement and avoids horizontal document overflow')
  assert.deepEqual(errors, [])
  await writeFile(join(output, 'result.json'), JSON.stringify({ ok: true, runtime: '0.3.0-rc.5', browser: browser.version(), adapterSHA256, checks, errors, measurements,
    limitations: ['Synthetic Host/service sources and an absent Session scope; no real account, cloud API or native Electron window.',
      'Generated bundle factories run with real RC5 SlotRegistry, renderer, sidebar and imported primitives; this is not the product boot loader.',
      'Platform/cloud business plugins are represented by synthetic slot contributions; layout reinstallation unmounts React first, as RC5 requires a root owner.',
      'No desktop installer, updater, upload or long-duration renewal coverage.'] }, null, 2))
  console.log(JSON.stringify({ checks, errors }))
} catch (error) {
  await writeFile(join(output, 'failure.json'), JSON.stringify({ error: error.stack, errors, body: await page.locator('body').innerText(), fixtureError: await page.evaluate(() => window.fixtureError) }, null, 2))
  await page.screenshot({ path: join(output, 'failure.png') })
  throw error
} finally { await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve)) }
