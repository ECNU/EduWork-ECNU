export const uninstaller='Uninstall EduWork-Electron.exe'
export const installerTool='7za.exe'
export const nsisInputs=[uninstaller,installerTool]
// Preserve the two early pilot releases. From the December 15 rollout on,
// every Windows dev release includes both packages. Stable uses its own policy.
const devVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-dev\.(\d{4})(\d{2})(\d{2})\.[1-9]\d*$/
export function hasDevInstaller(version) {
  if (version === '0.4.16-dev.20261213.1' || version === '0.4.16-dev.20261213.2') return true
  const match = typeof version === 'string' && devVersion.exec(version)
  if (!match) return false
  const [, major, minor, patch, year, month, day] = match
  const date = [year, month, day].join('-')
  const parsed = new Date(date)
  if (date < '2026-12-15' || !Number.isFinite(parsed.getTime()) || !parsed.toISOString().startsWith(date)) return false
  return +major > 0 || +minor > 4 || (+minor === 4 && +patch >= 16)
}
export const feedURL = 'https://ecnunic-data-cdn.oss-cn-shanghai.aliyuncs.com/chatecnu-work/releases-installed/windows-x64'
export const setupFile = version => 'EduWork@ECNU-Setup-' + version + '-x64.exe'
export const outerTargets = (product,version) => [
  product+'-Setup.exe', ...(hasDevInstaller(version) ? [setupFile(version)] : [])
]
