export const errors = {
  not_connected: '请先登录学校账号。',
  sign_in_required: '学校登录已失效，请重新登录。',
  authorization_required: '请重新登录学校账号后重试。',
  identity_unavailable: '当前登录组件尚不支持云端会话，请更新组件。',
  permission_denied: '当前账号没有访问权限。',
  account_changed: '登录状态已变化，请刷新后重试。',
  not_configured: '请更新服务配置后重启。',
  rate_limited: '请求较多，请稍后重试。',
  too_large: '内容超过当前可读取的范围。', history_changed: '云端内容已更新，请重新打开。',
  timeout: '读取超时，请稍后重试。', cancelled: '读取已取消，可以重新打开。',
}
export const errorText = state => errors[state] ?? '暂时无法读取，请稍后重试。'
