export const uninstaller='Uninstall EduWork-Electron.exe'
export const installerTool='7za.exe'
export const installerFrame='window-frame.dll'
// The first school 0.5 preview still shipped standalone Node.
export function usesBrowserLauncher(version) {
  if (!hasWindowsInstaller(version)) return false
  const [, major, minor, patch, year, month, day] = versionPattern.exec(version)
  if (+major > 0 || +minor > 5 || (+minor === 5 && +patch > 0)) return true
  return +minor === 5 && (!year || year + month + day >= '20261226')
}
export function nsisInputs(version) {
  if (!hasWindowsInstaller(version)) return []
  const [,major,minor]=versionPattern.exec(version)
  return +major>0 || +minor>=5 ? [uninstaller,installerTool,installerFrame] : [uninstaller,installerTool]
}
// The version determines both the package set and the electron-updater channel.
// Keep older releases verifiable with their original signature targets.
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-dev\.(\d{4})(\d{2})(\d{2})\.[1-9]\d*)?$/
const stable = Object.freeze({ releaseChannel:'stable', channel:'latest', metadata:'latest.yml' })
const preview = Object.freeze({ releaseChannel:'development', channel:'dev', metadata:'dev.yml' })

export function installerPolicy(version) {
  const match = typeof version === 'string' && versionPattern.exec(version)
  if (!match) return
  const [, major, minor, patch, year, month, day] = match
  if (!(+major > 0 || +minor > 4 || (+minor === 4 && +patch >= 16))) return
  if (!year) return stable
  if (version === '0.4.16-dev.20261213.1' || version === '0.4.16-dev.20261213.2') return preview
  const date = [year, month, day].join('-')
  const parsed = new Date(date)
  if (date >= '2026-12-15' && Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(date)) return preview
}
export const hasWindowsInstaller = version => Boolean(installerPolicy(version))
export const feedURL = 'https://ecnunic-data-cdn.oss-cn-shanghai.aliyuncs.com/chatecnu-work/releases-installed/windows-x64'
export const setupFile = version => 'EduWork@ECNU-Setup-' + version + '-x64.exe'
export const outerTargets = (product,version) => [
  product+'-Setup.exe', ...(hasWindowsInstaller(version) ? [setupFile(version)] : [])
]
