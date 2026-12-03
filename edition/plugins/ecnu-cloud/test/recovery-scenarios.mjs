import assert from 'node:assert/strict'

export async function recoveryScenarios(page, snap, checks) {
  const sidebar = page.getByRole('navigation', { name: 'ChatECNU 会话与项目' }), main = page.locator('main')
  for (const [method, state, expected, label] of [
    ['cloudList', 'authorization_required', '请重新登录学校账号后重试', '重新读取'],
    ['cloudProjects', 'authorization_required', '请重新登录学校账号后重试', '重新读取'],
    ['cloudList', 'sign_in_required', '学校登录已失效', '重新读取'],
    ['cloudProjects', 'permission_denied', '当前账号没有访问权限', '重新读取'],
    ['cloudList', 'unavailable', '暂时无法读取', '重新读取'],
    ['cloudState', 'not_configured', '请更新服务配置后重启', '重新读取'],
  ]) {
    await page.reload()
    await sidebar.getByRole('button', { name: '云端示例一', exact: true }).waitFor()
    await page.evaluate(([method, state]) => { window.fixture.fail(method, state); return window.fixture.refresh() }, [method, state])
    const alert = sidebar.getByRole('alert').filter({ hasText: expected })
    await alert.waitFor()
    const text = await alert.textContent()
    if (['permission_denied', 'unavailable', 'not_configured'].includes(state)) assert.doesNotMatch(text, /重新登录/)
    if (method !== 'cloudState') await sidebar.getByRole('button', { name: method === 'cloudProjects' ? '查看全部项目' : '查看全部会话', exact: true }).click()
    await main.getByRole('button', { name: '刷新云端内容' }).click()
    const mainAlert = main.getByRole('alert').filter({ hasText: expected })
    await mainAlert.waitFor(); await mainAlert.getByRole('button', { name: label, exact: true }).waitFor()
    if (state === 'authorization_required') await snap('reauthorization-' + method)
    assert.equal(await main.getByText('还没有会话', { exact: true }).count(), 0)
    await page.evaluate(method => window.fixture.fail(method), method)
    await mainAlert.getByRole('button', { name: label, exact: true }).click()
    await main.getByRole('button', { name: method === 'cloudProjects' ? '研究项目' : '云端示例一', exact: true }).waitFor()
    await alert.getByRole('button', { name: label, exact: true }).click()
    await sidebar.getByRole('button', { name: '云端示例一', exact: true }).waitFor()
    assert.equal(await sidebar.getByRole('alert').count(), 0)
    assert.equal(await page.evaluate(() => window.fixture.sent.length + window.fixture.imports.size + window.fixture.bindings.size), 0)
    checks.push(`${method}/${state}: distinct recovery guidance in sidebar and page; reread recovers without data mutation or forced logout`)
  }
}
