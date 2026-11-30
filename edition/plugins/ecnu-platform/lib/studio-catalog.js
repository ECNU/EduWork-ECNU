// Business visibility is owned by the server. These are protocol/URL limits,
// never a list of known Studio IDs or locally inferred OAuth entitlements.
export const studioID = /^[a-z][a-z0-9-]{0,63}$/u
export function studioCatalog(body, origin) {
  if (!Array.isArray(body?.studios) || body.studios.length > 100) throw Error('Invalid Studio directory')
  const seen = new Set()
  return body.studios.map(row => {
    if (!row || typeof row.id !== 'string' || !studioID.test(row.id) || seen.has(row.id) || typeof row.title !== 'string' || !row.title.trim() || row.title.length > 200 ||
      typeof row.description !== 'string' || row.description.length > 2000 || typeof row.entry_url !== 'string' || row.entry_url.length > 2048 ||
      !row.entry_url.startsWith('/') || row.entry_url.startsWith('//') || /[\\\s]/u.test(row.entry_url) ||
      !Array.isArray(row.required_scopes) || row.required_scopes.length > 100 || row.required_scopes.some(scope => typeof scope !== 'string' || !scope || scope.length > 200)) throw Error('Invalid Studio entry')
    const url = new URL(row.entry_url, origin)
    if (url.origin !== origin || url.username || url.password || url.search ||
      url.pathname !== '/html/embedded/' || url.hash !== `#/${row.id}`) throw Error('Untrusted Studio entry')
    seen.add(row.id)
    return { target: row.id, title: row.title, description: row.description, entryURL: url.href, requiredScopes: [...row.required_scopes] }
  })
}
export const publicStudios = rows => rows.map(({ target, title, description }) => ({ target, title, description }))
