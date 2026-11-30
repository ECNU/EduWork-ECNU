// One native surface per application/account, shared across right-sidebar tabs.
// Hidden tabs must never send geometry that hides a newer foreground tab.
export function createWorkbenchBridge(api, hasTabs) {
  let owner = null, revision = Date.now() * 1000, disposed = false
  const listeners = new Set(), handles = new Map(), generations = new Map()
  const notify = () => { for (const listener of listeners) listener() }
  const hide = token => {
    const row = handles.get(token?.target)
    if (row) void api('platformLayout', { ...row, visible: false, bounds: { x: 0, y: 0, width: 0, height: 0 }, revision: ++revision }).catch(() => {})
  }
  const close = target => {
    generations.set(target, (generations.get(target) ?? 0) + 1)
    const row = handles.get(target); handles.delete(target)
    if (owner?.target === target) { owner = null; notify() }
    if (row) void api('platformClose', row).catch(() => {})
  }
  return {
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) }, getSnapshot: () => owner,
    claim(token) { if (disposed || owner === token) return; hide(owner); owner = token; notify() },
    release(token) { if (owner !== token) return; hide(token); owner = null; notify() },
    drop: close,
    reconcile(targets) { for (const target of targets) if (!hasTabs(target)) close(target) },
    async call(token, method, input) {
      if (disposed) return { state: 'closed' }
      if (method === 'platformLayout') {
        if (owner !== token) return { state: 'stale' }
        return api(method, { ...input, revision: ++revision })
      }
      const generation = generations.get(token.target) ?? 0
      const result = await api(method, input)
      if (method === 'platformOpen' && result.handle) {
        if (disposed || generation !== (generations.get(token.target) ?? 0) || !hasTabs(token.target)) {
          // A newly opened tab may have joined the same pending Host open.
          if (disposed || !hasTabs(token.target)) await api('platformClose', { lease: input.lease, handle: result.handle }).catch(() => {})
          return { state: 'closed' }
        }
        handles.set(token.target, { lease: input.lease, handle: result.handle })
      }
      return result
    },
    dispose() { disposed = true; for (const target of handles.keys()) close(target); listeners.clear() },
  }
}
