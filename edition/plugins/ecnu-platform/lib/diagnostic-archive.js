import JSZip from './jszip.cjs'

const version = /^[0-9]+(?:\.[0-9]+){1,4}(?:-[a-z]+\.[\d.]+)?$/i
const names = /^(?:desktop-host|startup-error|host|desktop-shell|dsh-web|update)\.log(?:\.1)?$/
const status = /^(?:ok|idle|ready|checking|starting|started|running|finished|pending|downloading|completed|installed|available|unavailable|disabled|failed|error|success|stable|development|portable|installed|unknown|cancelled|skipped|missing|included|unreadable|too-large|not-regular|budget-exhausted)$/i
const timestamp = /\b\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d{1,6})?Z?\b/
// A code-shaped string may be a document name or text from a request.
const code = /\b(?:FILE_NOT_FOUND|UPLOAD_FAILED|BOOTSTRAP_REQUIRED|CONFIG_INVALID|STARTUP_FAILED|UPDATE_FAILED|ERR_CONNECTION_RESET|ERR_CONNECTION_REFUSED|ERR_NETWORK_CHANGED|ERR_NAME_NOT_RESOLVED|ERR_TIMED_OUT|EACCES|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ENOENT|EPERM|EPIPE|ENOSPC)\b/
const http = /\b(?:HTTP(?:\/\d(?:\.\d)?)?|status(?:Code)?)["':= ]+([45]\d\d)\b/i

// Exported logs can include multiline content that cannot be safely scrubbed
// line by line. Only reconstruct typed fields, never forward free-form strings.
function events(text) {
  const output = []
  if (text.includes('\0')) return output
  for (const line of text.split('\n')) {
    if (line.length > 8192) continue
    const level = line.match(/\b(error|warn|warning|fatal|failed|timeout)\b/i)?.[1]?.toLowerCase()
    const error = line.match(code)?.[0], response = line.match(http)?.[1]
    if (error || response || level) {
      output.push([line.match(timestamp)?.[0], level, error, response && 'HTTP ' + response].filter(Boolean).join(' '))
    }
  }
  return output.slice(-250)
}

export async function schoolArchive(bytes, clientVersion) {
  const source = await JSZip.loadAsync(bytes, { checkCRC32: true })
  const text = async name => new TextDecoder('utf-8', { fatal: true }).decode(await source.file(name).async('uint8array'))
  const summary = JSON.parse(await text('summary.json'))
  if (summary.product !== 'EduWork' || summary.shell !== 'electron' || summary.version !== clientVersion ||
      !version.test(clientVersion) || summary.privacy?.includesCredentialStore !== false || summary.privacy?.includesProjectFiles !== false) throw Error('Invalid desktop export')
  const system = {}
  for (const key of ['platform', 'arch', 'release', 'node', 'electron']) {
    const value = summary.system?.[key]
    if (typeof value === 'string' && (version.test(value) || /^(win32|darwin|linux|arm64|x64|ia32)$/.test(value))) system[key] = value
  }
  const report = { version: clientVersion, system, configurationValid: summary.configuration?.valid === true }
  const components = JSON.parse(await text('components.json'))
  report.components = components.filter(row => /^@(?:deepseek-ai|eduwork|chatecnu-work)\/[a-z0-9-]{1,80}$/.test(row.name)
    && typeof row.version === 'string' && version.test(row.version)).map(({ name, version }) => ({ name, version }))
  const output = new JSZip()
  for (const name of ['metadata/desktop-start.json', 'metadata/migration.json', 'metadata/release.json', 'update-status.json', 'content-update-status.json']) {
    if (!source.file(name)) continue
    const info = JSON.parse(await text(name)), fields = {}
    for (const key of ['state', 'status', 'phase', 'policy', 'channel', 'distribution', 'version', 'currentVersion', 'latestVersion', 'dshVersion', 'code']) {
      const v = info[key]
      if (typeof v === 'string' && v.length <= 80 && (status.test(v) || version.test(v) || (key === 'code' && v.match(code)?.[0] === v))) fields[key] = v
    }
    for (const key of ['configurationRevision', 'skillsRevision', 'downloadedBytes', 'totalBytes']) {
      if (Number.isSafeInteger(info[key]) && info[key] >= 0) fields[key] = info[key]
    }
    report[name] = fields
  }
  report.logs = {}
  for (const entry of summary.files) {
    if (!entry.name.startsWith('logs/') || !names.test(entry.name.slice(5))) continue
    const name = entry.name.slice(5)
    const rows = source.file(entry.name) ? events(await text(entry.name)) : []
    report.logs[name] = { included: entry.status === 'included', truncated: !!entry.truncated, events: rows.length }
    if (rows.length) output.file(name.replace(/\.log\.1$/, '-previous.log'), rows.join('\n') + '\n')
  }
  output.file('summary.log', JSON.stringify(report, null, 2) + '\n')
  return output.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}
