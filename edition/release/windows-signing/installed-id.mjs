export const uninstaller='Uninstall EduWork-Electron.exe'
export const installerTool='7za.exe'
export const nsisInputs=[uninstaller,installerTool]
// Keep the school pilot explicit. Other releases keep their original protocol.
export const hasDevInstaller = version => ['0.4.16-dev.20261213.1', '0.4.16-dev.20261213.2', '0.4.16-dev.20261215.1'].includes(version)
export const feedURL = 'https://ecnunic-data-cdn.oss-cn-shanghai.aliyuncs.com/chatecnu-work/releases-installed/windows-x64'
export const setupFile = version => 'EduWork@ECNU-Setup-' + version + '-x64.exe'
export const outerTargets = (product,version) => [
  product+'-Setup.exe', ...(hasDevInstaller(version) ? [setupFile(version)] : [])
]
