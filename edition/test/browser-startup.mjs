import assert from 'node:assert/strict'

// Attach only to the isolated candidate. Leave onboarding and all interaction
// checks to desktop-smoke, including its original Settings visibility check.
export async function waitForWorkbench(chromium, cdp, productName, deadline) {
  const remaining = () => {
    const timeout = deadline - Date.now()
    assert.ok(timeout > 0, 'School workbench did not start within the launch deadline')
    return { timeout }
  }
  const browser = await chromium.connectOverCDP(cdp, remaining())
  try {
    const page = browser.contexts().flatMap(context => context.pages())
      .find(page => page.url().startsWith('dsh-app://app/'))
    assert.ok(page, 'Missing candidate desktop page')
    await page.getByRole('button', { name: /^(新建会话|New session)$/i }).first().waitFor(remaining())
    await page.waitForFunction(name => document.title === name, productName, remaining())
  } finally {
    await browser.close()
  }
}
