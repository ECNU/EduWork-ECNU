// Interpret only an explicit OAuth error from the bound service, never a 403
// alone or a message substring. Keep bodies and credentials out of UI/tool errors.
export async function insufficientScope(response, signal) {
  if (response.status !== 403) return false
  if (/\bBearer\s+[^\r\n]*\berror="insufficient_scope"(?:\s|,|$)/i.test(response.headers.get('www-authenticate') ?? '')) return true
  if (!/^application\/(?:[\w.+-]+\+)?json(?:;|$)/i.test(response.headers.get('content-type') ?? '') || !response.body) return false
  if (Number(response.headers.get('content-length')) > 16384) return false
  const reader = response.body.getReader(), chunks = []; let bytes = 0
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    while (true) {
      signal?.throwIfAborted()
      const next = await reader.read(); if (next.done) break
      bytes += next.value.length; if (bytes > 16384) return false
      chunks.push(next.value)
    }
    signal?.throwIfAborted()
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return body?.code === 'insufficient_scope' || body?.error === 'insufficient_scope' || body?.error?.code === 'insufficient_scope'
  } catch { signal?.throwIfAborted(); return false }
  finally { signal?.removeEventListener('abort', cancel); await reader.cancel().catch(() => {}); reader.releaseLock() }
}

export const authorizationMessage = '请重新登录学校账号后重试。'
