import assert from 'node:assert/strict'
import test from 'node:test'
import { waitForWorkbench } from './browser-startup.mjs'

test('a CDP target alone cannot start the school interaction checks', async () => {
  const events = []
  const productName = 'Test edition'
  const desktop = {
    url: () => 'dsh-app://app/',
    getByRole(role, { name }) {
      assert.equal(role, 'button')
      for (const text of ['New session', '新建会话']) assert.match(text, name)
      return { first: () => ({ waitFor: async () => events.push('mounted') }) }
    },
    async waitForFunction(check, title) {
      assert.equal(title, productName)
      events.push('branded')
    },
  }
  const chromium = { connectOverCDP: async () => ({
    contexts: () => [{ pages: () => [{ url: () => 'about:blank' }, desktop] }],
    close: async () => events.push('detach'),
  }) }
  await waitForWorkbench(chromium, 'fixture', productName, Date.now() + 5000)
  assert.deepEqual(events, ['mounted', 'branded', 'detach'])
  desktop.waitForFunction = async () => { throw Error('branding missing') }
  await assert.rejects(waitForWorkbench(chromium, 'fixture', productName, Date.now() + 5000), /branding missing/)
  assert.equal(events.at(-1), 'detach')
  await assert.rejects(waitForWorkbench(chromium, 'fixture', productName, Date.now() - 1), /launch deadline/)
})
