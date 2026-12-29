import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { resolve, join } from 'node:path'
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
const tools=process.env.EDUWORK_UI_TEST_TOOLS
if (!tools) throw Error('Select the isolated React 19 UI test dependencies')
const require=createRequire(join(resolve(tools),'package.json'))
const {chromium}=require('playwright-core'), {build}=require('esbuild')
if (!process.env.DSH_OIDC_PACKAGE_ROOT) throw Error('Select a built public OIDC package')
if (!process.env.EDUWORK_TEST_RUNTIME) throw Error('Select the pinned RC5 Runtime for real DSH UI primitives')
const react=await build({
  stdin:{contents:`import * as React from 'react'
    import * as DOM from 'react-dom'
    import {createRoot} from 'react-dom/client'
    import * as JSX from 'react/jsx-runtime'
    window.React=React
    window.ReactDOM={...DOM,createRoot}
    window.require=name=>({'react':React,'react-dom':DOM,'react/jsx-runtime':JSX})[name]`,
    resolveDir:resolve(tools),loader:'js'},
  bundle:true,write:false,platform:'browser',
})
// The fixture uses the real published components, including Modal focus management.
// Production resolves this module from the desktop's preloaded module table.
const primitiveEntry=[...['Button','Modal','Toast','Tooltip'].map(name=>`export {${name}} from './node_modules/@deepseek-ai/dsh-client-ui-primitives/src/client/${name}.tsx'`),"export {ICON_SYMBOLS,IconLikeFillRegular,IconLikeOutlineRegular,IconDislikeFillRegular,IconDislikeOutlineRegular,IconWarningOutlineRegular} from './node_modules/@deepseek-ai/dsh-client-ui-primitives/src/client/icons/index.tsx'"].join('\n')
const primitives=await build({stdin:{contents:primitiveEntry,resolveDir:process.env.EDUWORK_TEST_RUNTIME,loader:'js'},outfile:'primitives.js',bundle:true,write:false,format:'iife',globalName:'DSHPrimitives',platform:'browser',jsx:'automatic',external:['react','react/*','react-dom','react-dom/*'],nodePaths:[join(resolve(tools),'node_modules')]})
const themeRoot=join(process.env.EDUWORK_TEST_RUNTIME,'node_modules/@deepseek-ai/dsh-web-frontend/dist/assets')
const themeStyles=join(process.env.EDUWORK_TEST_RUNTIME,'node_modules/@deepseek-ai/dsh-client-ui-theme/src/styles')
const theme=(await Promise.all([...((await readdir(themeRoot)).filter(name=>name.endsWith('.css')).map(name=>join(themeRoot,name))), ...['base.css','corner-shape.css','design-platform.css','focus.css','scrollbar.css'].map(name=>join(themeStyles,name))].map(path=>readFile(path,'utf8')))).join('\n')
const assets = new Map([
  ['/primitives.js',primitives.outputFiles.find(file=>file.path.endsWith('.js')).contents],
  ['/primitives.css',primitives.outputFiles.find(file=>file.path.endsWith('.css')).contents],
  ['/theme.css',theme],
  ['/react.js',react.outputFiles[0].contents],
  ['/public.js', await readFile(join(process.env.DSH_OIDC_PACKAGE_ROOT, 'lib/client.js'))],
  ['/feedback.js', await readFile(new URL('../lib/client.js', import.meta.url))], ['/fixture.js', await readFile(new URL('./browser-fixture.js', import.meta.url))],
])
const server = createServer((req, res) => {
  const asset = assets.get(new URL(req.url, 'http://127.0.0.1').pathname)
  if (asset) { res.writeHead(200, { 'content-type': req.url.endsWith('.css')?'text/css':'text/javascript' }); res.end(asset); return }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end('<html lang="zh-CN"><head><meta charset="utf-8"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/primitives.css"></head><body style="font-family:system-ui"><div id="root"></div><script src="/react.js"></script><script src="/primitives.js"></script><script src="/fixture.js"></script><script src="/public.js"></script><script src="/feedback.js"></script><script>mountFixture()</script></body></html>')
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const browser = await chromium.launch({ channel: 'msedge', headless: true }), context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 960, height: 800 } }), page = await context.newPage()
const errors = [], checks = [], output = process.env.EDUWORK_TEST_OUTPUT ? pathToFileURL(process.env.EDUWORK_TEST_OUTPUT + '/') : new URL('../browser-evidence/', import.meta.url); await mkdir(output, { recursive: true })
page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(10000)
const school = page.getByRole('region', { name: '学校模型历史回答' }), personal = page.getByRole('region', { name: '个人模型回答' }), dialog = page.getByRole('dialog')
try {
  await page.goto(`http://127.0.0.1:${server.address().port}`); await school.getByRole('button', { name: '点赞', exact: true }).waitFor()
  assert.equal(await personal.getByRole('button').count(), 0)
  assert.equal((await page.evaluate(() => window.fixture.state())).reads, 0)
  const action = school.getByRole('button', { name: '点赞', exact: true })
  const assertActionSizes = async (delta = 0) => {
    const dimensions = await school.locator('.ecnu-feedback-action').evaluateAll(buttons =>
      buttons.map(button => {
        const box = button.getBoundingClientRect(), icon = button.querySelector('svg').getBoundingClientRect()
        return [box.width, box.height, icon.width, icon.height]
      }))
    const expected = [28 + delta, 28 + delta, 16 + delta, 16 + delta]
    assert.deepEqual(dimensions, [expected, expected])
  }
  assert.equal(await action.evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)')
  await assertActionSizes()
  // The desktop can inject the shared Button rules after the school plugin.
  await page.addStyleTag({ content: primitives.outputFiles.find(file => file.path.endsWith('.css')).text })
  await assertActionSizes()
  for (const delta of [-2, 2, 4]) {
    await school.evaluate((node, value) => node.style.setProperty('--dsh-content-font-delta', value + 'px'), delta)
    await assertActionSizes(delta)
  }
  await school.evaluate(node => node.style.removeProperty('--dsh-content-font-delta'))
  checks.push('both action icons match the chat row across CSS order and font sizes')
  await page.screenshot({ path: fileURLToPath(new URL('feedback-actions-light.png', output)), animations: 'disabled' })
  await action.hover(); assert.notEqual(await action.evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)')
  await page.mouse.move(0, 0); await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
  assert.equal(await action.evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)')
  await page.screenshot({ path: fileURLToPath(new URL('feedback-actions-dark.png', output)), animations: 'disabled' })
  await page.evaluate(() => document.body.removeAttribute('data-ds-dark-theme'))
  checks.push('unselected feedback actions are transparent with 16px icons and 28px targets; hover/dark styles use RC5 tokens')
  await page.evaluate(() => window.fixture.selectPersonal())
  await school.getByRole('button', { name: '点赞', exact: true }).click(); await dialog.waitFor()
  assert.equal((await page.evaluate(() => window.fixture.state())).posts.length, 0)
  assert.equal(await page.locator('dialog').count(),0,'Use DSH Modal rather than a parallel native dialog')
  assert.equal(await dialog.locator('details').getAttribute('open'),null)
  await dialog.getByText('预览将发送的问答正文').click(); await dialog.getByText('用户可见的问题', { exact: true }).waitFor()
  assert.match(await dialog.innerText(), /发送给 ChatECNU/)
  await dialog.getByRole('button', { name: '取消' }).click(); await dialog.waitFor({ state: 'hidden' })
  assert.equal((await page.evaluate(() => window.fixture.state())).posts.length, 0)
  checks.push('only original school-provider answers show controls; model switch preserves them; preview/cancel never submits')
  await school.getByRole('button', { name: '点踩', exact: true }).click(); await dialog.getByRole('textbox').fill('这部分需要核对。')
  await dialog.getByRole('button',{name:'回答不准确',exact:true}).click()
  await page.screenshot({ path: fileURLToPath(new URL('feedback-preview.png', output)), animations: 'disabled' })
  await dialog.getByRole('button', { name: '提交反馈' }).click(); await dialog.waitFor({ state: 'hidden' })
  await school.getByRole('button', { name: '撤回点踩' }).waitFor()
  await assertActionSizes()
  const first = (await page.evaluate(() => window.fixture.state())).posts[0]
  assert.equal(first.session, 'local-session'); assert.equal(first.message, 'school-message'); assert.equal(first.action.favorite, -1); assert.equal(first.action.confirmed, true)
  assert.deepEqual(first.action.reason, ['回答不准确']); assert.equal(first.action.desc, '这部分需要核对。')
  await page.evaluate(async () => { window.fixture.remount(); await new Promise(requestAnimationFrame) })
  await school.getByRole('button', { name: '点赞', exact: true }).focus()
  await school.getByRole('button', { name: '撤回点踩' }).waitFor()
  await school.getByRole('button', { name: '点赞', exact: true }).click(); await dialog.getByRole('button', { name: '提交反馈' }).click()
  await school.getByRole('button', { name: '撤回点赞' }).waitFor()
  await assertActionSizes()
  await school.getByRole('button', { name: '撤回点赞' }).click()
  await school.getByRole('button', { name: '点赞', exact: true }).waitFor()
  assert.deepEqual((await page.evaluate(() => window.fixture.state())).posts.map(value => value.action.favorite), [-1, 1, 0])
  checks.push('submit, reopening, changing rating and retraction preserve message/conversation identity')
  const readCount = (await page.evaluate(() => window.fixture.state())).reads
  await page.evaluate(async () => { window.fixture.delayRead(); window.fixture.remount(); await new Promise(requestAnimationFrame) })
  await school.getByRole('button', { name: '点赞', exact: true }).focus()
  await page.waitForFunction(count => window.fixture.state().reads > count, readCount)
  await school.getByRole('button', { name: '点赞', exact: true }).click(); await dialog.getByRole('button', { name: '提交反馈' }).click()
  await school.getByRole('button', { name: '撤回点赞' }).waitFor()
  await page.evaluate(() => window.fixture.releaseRead())
  await school.getByRole('button', { name: '撤回点赞' }).click(); await school.getByRole('button', { name: '点赞', exact: true }).waitFor()
  assert.deepEqual((await page.evaluate(() => window.fixture.state())).posts.map(value => value.action.favorite), [-1, 1, 0, 1, 0])
  checks.push('a delayed hover read cannot overwrite a later submitted rating')
  await page.evaluate(async () => { window.fixture.deny(true); window.fixture.remount(); await new Promise(requestAnimationFrame) })
  await school.getByRole('button', { name: '点赞', exact: true }).click()
  await dialog.getByText('当前账户暂时无法使用反馈功能，请稍后重试或联系管理员。').waitFor()
  assert.equal(await dialog.getByRole('button', { name: '提交反馈' }).isDisabled(), true)
  assert.equal(await dialog.getByRole('button', { name: /授权|申请/ }).count(), 0)
  assert.equal((await page.evaluate(() => window.fixture.state())).posts.length, 5)
  await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' })
  assert.equal(await school.getByRole('button', { name: '点赞', exact: true }).evaluate(node => node === document.activeElement), true)
  checks.push('server denial shows an error without authorization prompts or submissions; Escape restores focus')
  await page.evaluate(() => window.fixture.deny(false))
  await school.getByRole('button', { name: '点赞', exact: true }).click()
  await dialog.getByRole('textbox').fill('续期后仍保留的草稿')
  assert.equal(await dialog.getByRole('textbox').evaluate(node=>node===document.activeElement),true)
  await page.evaluate(()=>window.fixture.refreshCredentials())
  assert.equal(await dialog.getByRole('textbox').inputValue(),'续期后仍保留的草稿')
  assert.equal(await dialog.getByRole('button',{name:'提交反馈'}).isEnabled(),true)
  await page.evaluate(async()=>{ window.fixture.failRead(true); await window.fixture.refreshCredentials() })
  await dialog.getByRole('button',{name:'重试'}).waitFor()
  assert.equal(await dialog.getByRole('button',{name:'提交反馈'}).isDisabled(),true)
  await page.evaluate(()=>window.fixture.failRead(false)); await dialog.getByRole('button',{name:'重试'}).click()
  assert.equal(await dialog.getByRole('textbox').inputValue(),'续期后仍保留的草稿')
  assert.equal(await dialog.getByRole('button',{name:'提交反馈'}).isEnabled(),true)
  checks.push('same-account renewal keeps drafts; failed identity revalidation disables submit and retries without losing text')
  await page.setViewportSize({width:360,height:560}); await page.emulateMedia({colorScheme:'dark'})
  await page.evaluate(()=>document.body.setAttribute('data-ds-dark-theme',''))
  await dialog.getByText('预览将发送的问答正文').click()
  await page.screenshot({path:fileURLToPath(new URL('feedback-narrow-dark.png',output)), animations:'disabled'})
  assert.notEqual(await dialog.evaluate(node=>getComputedStyle(node).backgroundColor),'rgba(0, 0, 0, 0)')
  assert.equal(await dialog.evaluate(node=>{const r=node.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight}),true)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  for(let n=0;n<10;n++){await page.keyboard.press('Tab');assert.equal(await dialog.evaluate(node=>node.contains(document.activeElement)),true)}
  checks.push('official Modal traps keyboard focus and remains inside a narrow dark viewport')
  await page.evaluate(()=>window.fixture.failSubmit(true)); await dialog.getByRole('button',{name:'提交反馈'}).click()
  await dialog.getByText('反馈服务暂不可用，请稍后重试。').waitFor()
  assert.equal(await dialog.getByRole('textbox').inputValue(),'续期后仍保留的草稿')
  await page.evaluate(()=>window.fixture.failSubmit(false)); await page.keyboard.press('Escape')
  checks.push('failed submissions keep the draft available for retry')
  await page.setViewportSize({width:960,height:800})
  await page.evaluate(() => window.fixture.delay())
  await school.getByRole('button', { name: '点赞', exact: true }).click(); await dialog.getByRole('button', { name: '提交反馈' }).click()
  await page.waitForFunction(() => window.fixture.state().posts.length === 7)
  await dialog.getByRole('button',{name:'正在提交…'}).waitFor()
  assert.equal(await dialog.getByRole('button',{name:'正在提交…'}).isDisabled(),true)
  await page.evaluate(() => window.fixture.switchAccount()); await page.evaluate(() => window.fixture.release())
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await school.getByRole('button', { name: '撤回点赞' }).count(), 0)
  checks.push('account changes close drafts and ignore late write results')
  assert.deepEqual(errors, [])
  await writeFile(new URL('result.json', output), JSON.stringify({ passed: true, checks, errors }, null, 2)); console.log(`${checks.length} compiled feedback browser checks passed`)
} catch (error) { console.error(JSON.stringify({ errors, checks, text: await page.locator('body').innerText() })); throw error }
finally { await browser.close(); await new Promise(resolve => { server.close(resolve); server.closeAllConnections() }) }
