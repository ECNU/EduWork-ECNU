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

// Reconstruct a bounded typed summary. Never pass through a crash file,
// free text, PID, app paths, console, raw logs or an entire input object.
function crashFacts(data) {
  if (data?.schemaVersion !== 1) return
  const validTime = time => typeof time === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(time) &&
    Number.isFinite(Date.parse(time)) && new Date(time).toISOString() === time
  const release = value => typeof value === 'string' && /^\d{1,4}(?:\.\d{1,8}){1,3}(?:-(?:dev|rc|beta|alpha)(?:\.\d{1,8}){1,3})?$/.test(value)
  const numbers = (row, keys) => Object.fromEntries(keys.filter(k => Number.isSafeInteger(row[k]) && row[k] >= 0).map(k => [k, row[k]]))
  const select = (rows, n, fn) => Array.isArray(rows) ? rows.slice(0, n).filter(row => row && typeof row === 'object').map(fn).filter(Boolean) : []
  function exit(row) {
    if (Number.isInteger(row.code) && row.code >= -2147483648 && row.code <= 4294967295) return { code: row.code }
    if (row.code === null && typeof row.signal === 'string' && /^SIG(?:ABRT|KILL|TERM|INT|SEGV|BUS|ILL|TRAP|FPE|HUP|QUIT|BREAK|SYS|PIPE|XCPU|XFSZ)$/.test(row.signal)) return { signal: row.signal }
  }
  const markers = values => Array.isArray(values) ? values.slice(0, 7).filter(v =>
    ['heap-out-of-memory','fatal-error','allocation-failed','uncaught-exception','native-assertion','stack-overflow','disk-full'].includes(v)) : []
  return {
    reports: select(data.reports, 10, row => {
      if (!validTime(row.time) || !['host','main','renderer','web-boot'].includes(row.source) || !['startup','running'].includes(row.phase)) return
      const result = { time: row.time, source: row.source, phase: row.phase, ...exit(row) }
      for (const key of ['version','dshVersion','electron','shellNode']) if (release(row[key])) result[key] = row[key]
      result.indicators = markers(row.indicators)
      return result
    }),
    hostExits: select(data.hostExits, 20, row => {
      const status = exit(row)
      if (!status || !validTime(row.time)) return
      const result = { time: row.time, ...status, ...numbers(row, ['durationMs','freeBytes','totalBytes']) }
      if (release(row.version)) result.version = row.version
      result.stderrIndicators = markers(row.stderrIndicators)
      if (typeof row.electronNode === 'boolean') result.electronNode = row.electronNode
      if (typeof row.sample?.node === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(row.sample.node)) {
        result.sample = { node: row.sample.node, ...numbers(row.sample, ['at','rss','heapUsed','heapTotal','heapLimit','external','arrayBuffers']) }
      }
      return result
    }),
    legacyHostExits: select(data.legacyHostExits, 20, row => {
      const status = exit(row)
      if (status && release(row.version)) status.version = row.version
      if (status && validTime(row.startedAt)) status.startedAt = row.startedAt
      return status
    }),
  }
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
  if (source.file('metadata/crashes.json')) {
    try {
      const raw = await text('metadata/crashes.json')
      if (raw.length <= 65536) report.crashes = crashFacts(JSON.parse(raw))
    } catch { /* Optional diagnostic information may be absent or damaged. */ }
  }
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
