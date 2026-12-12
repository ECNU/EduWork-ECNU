$ErrorActionPreference='Stop'
if ($env:RUNNER_OS -ne 'Windows' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true') { throw 'Hosted Windows only' }
$qa=Join-Path $env:RUNNER_TEMP 'transition-qa'
$evidence=Join-Path $qa 'evidence'
$root=Join-Path $env:LOCALAPPDATA 'Programs/EduWork/eduwork-chatecnu'
$data=Join-Path $env:LOCALAPPDATA 'EduWork/eduwork-chatecnu'
$exe=Join-Path $root 'EduWork-Electron.exe'
$cache=Join-Path $env:LOCALAPPDATA 'eduwork-installer-eduwork-chatecnu-updater'
$launch=Join-Path $data 'data/eduwork-chatecnu-electron/logs/desktop-start.json'
$v17='0.4.17-dev.20261210.1'
$v18='0.4.18-dev.20261210.1'
$hash17='99b76de25992954441337895c684269df31995c0ed94d26b5e5444ab5e77e93d'
$hash18='550ee1e305ab68c5c54ab128d4ff688970510abb96a12a0ee5b0e9ffe4cdf78f'
if ((Test-Path $root) -or (Test-Path $data) -or (Test-Path $cache)) {throw 'Dirty runner'}
New-Item -ItemType Directory -Force -Path $evidence | Out-Null
$setup=@(Get-ChildItem -LiteralPath "$qa/installer" -Filter "EduWork@ECNU-Setup-$v17-x64.exe" -File -Recurse)
if ($setup.Count -ne 1 -or (Get-FileHash -LiteralPath $setup[0].FullName).Hash -ne $hash17) {throw 'Unexpected installer'}
function Invoke-TestNode {
  & node @args
  if ($LASTEXITCODE) {throw "Failed $($args[0]) $($args[1])"}
}
function Wait-ReadyDesktop($version,$oldId=0) {
  $until=(Get-Date).AddMinutes(4)
  $state='no receipt yet'
  do {
    Start-Sleep -Seconds 2
    try {
      $record=Get-Content -Raw -LiteralPath $launch | ConvertFrom-Json
      $state="receipt $($record.productVersion), PID $($record.pid)"
      if ($record.productVersion -ne $version -or $record.pid -eq $oldId) {continue}
      $proc=Get-Process -Id $record.pid
      $state+=" window $($proc.MainWindowHandle) live $($proc.Responding) path $($proc.Path -eq $exe)"
      if ($proc.Path -ne $exe -or $proc.MainWindowHandle -eq 0 -or !$proc.Responding){continue}
      $meta=Get-Content -Raw -LiteralPath "$root/resources/app/eduwork.desktop.json" | ConvertFrom-Json
      if ($meta.productVersion -ne $version -or $meta.dataLayout -ne 'installed'){continue}
      Start-Sleep -Seconds 6
      $proc.Refresh()
      if (!$proc.HasExited -and $proc.Responding) { Write-Host "Responsive $version PID $($proc.Id)"; return $proc }
    } catch { $state=$_.Exception.Message }
  } while ((Get-Date) -lt $until)
  throw "Did not see responsive $version. Last observed: $state"
}
function Close-TestDesktop($proc) {
  if ($proc.Path -ne $exe -or !$proc.CloseMainWindow() -or !$proc.WaitForExit(60000)){throw 'Expected a clean desktop exit'}
}
function Start-ProbedDesktop($phase) {
  # Show the actual application under test in this disposable runner so it has a main HWND.
  $proc=Start-Process -FilePath $exe -ArgumentList @('--remote-debugging-port=18826','--remote-debugging-address=127.0.0.1') -WindowStyle Normal -PassThru -RedirectStandardOutput "$qa/$phase.out" -RedirectStandardError "$qa/$phase.err"
  return $proc.Id
}
$report=[ordered]@{scenario=$env:SCENARIO; stage='setup'}
function Save-Report {
  $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath "$evidence/chain.json"
}
try {
  if ($env:SCENARIO -eq 'migrated') {
    Invoke-TestNode qa-rehearsal/migrate.mjs handoff
    Invoke-TestNode qa-rehearsal/migrate.mjs verify
    $start=Wait-ReadyDesktop $v17
    $report.firstLaunch=$start.Id
    Close-TestDesktop $start
    if ($env:SINGLE_RANGES -eq 'yes') {
      $y=Join-Path $root 'resources/app-update.yml'
      $feed=Get-Content -LiteralPath $y -Raw
      if ($feed -notmatch 'provider: generic' -or $feed -match 'useMultipleRangeRequest') {throw 'Unexpected source config'}
      Add-Content -LiteralPath $y -Value "`nuseMultipleRangeRequest: false`n"
      $report.rangeSetting='single on installed 17, QA only'
    }
  } elseif($env:SCENARIO -eq 'sequential') {
    $p=Start-Process $setup[0].FullName -ArgumentList @('/S','/currentuser') -WindowStyle Hidden -PassThru
    if (!$p.WaitForExit(360000) -or $p.ExitCode -ne 0) {throw "Setup failure $($p.ExitCode)"}
    $y=Join-Path $root 'resources/app-update.yml'
    if ((Get-Content -LiteralPath $y -Raw) -notmatch 'provider: generic') { throw 'Expected generic QA feed' }
    Add-Content -LiteralPath $y -Value "`nuseMultipleRangeRequest: false`n"
    New-Item -ItemType Directory -Force -Path "$data/config" | Out-Null
    '{"schemaVersion":1,"desktop":{"closeAction":"exit"}}' | Set-Content -LiteralPath "$data/config/eduwork.jsonc" -Encoding utf8NoBOM
    $report.seededProfile=$true
  } else {throw 'Unexpected scenario'}
  $report.stage='seed installed user data'
  $report.cacheExists=Test-Path "$cache/installer.exe"
  if ($report.cacheExists) {
    $report.cacheValid=(Get-FileHash "$cache/installer.exe").Hash -eq $hash17
    if (!$report.cacheValid) {throw 'Wrong cache input'}
  }
  Save-Report
  Invoke-TestNode qa-rehearsal/next.mjs seed
  $report.stage='installed control'
  $id=Start-ProbedDesktop 'update'
  $old=Wait-ReadyDesktop $v17
  $report.updatePID=$old.Id
  Save-Report
  Invoke-TestNode qa-rehearsal/next.mjs update
  $report.stage='waiting for native relaunch'
  $json=Get-Content "$evidence/update.json" -Raw
  $since=[datetimeoffset]::Parse([regex]::Match($json,'"installAt"\s*:\s*"([^"]+)"').Groups[1].Value).LocalDateTime
  if (!$old.WaitForExit(90000)){throw 'Updater did not exit original program'}
  $report.exitSeconds=($old.ExitTime-$since).TotalSeconds
  $new=Wait-ReadyDesktop $v18 $old.Id
  $report.untilNewProcessSeconds=($new.StartTime-$since).TotalSeconds
  $report.restartToObservedSeconds=((Get-Date)-$since).TotalSeconds
  $report.nextBuildSingleRanges=(Get-Content -Raw "$root/resources/app-update.yml") -match 'useMultipleRangeRequest: false'
  $report.automaticPID=$new.Id
  $report.stage='verify before closing auto-launched process'
  Invoke-TestNode qa-rehearsal/next.mjs verify
  $new.Refresh()
  if ($new.HasExited -or !$new.Responding) {throw 'Automatic launch lost'}
  Close-TestDesktop $new
  $report.stage='cold restart'
  $coldId=Start-ProbedDesktop 'cold'
  $cold=Wait-ReadyDesktop $v18 $new.Id
  Invoke-TestNode qa-rehearsal/next.mjs cold
  $report.coldPID=$cold.Id
  Close-TestDesktop $cold
  $report.stage='check Start menu'
  Save-Report
  $links=@(Get-ChildItem -LiteralPath ([Environment]::GetFolderPath('Programs')) -Recurse -File -Filter '*EduWork*.lnk' | Where-Object {$_.Name -notmatch 'Uninstall|卸载'})
  $report.menuCount=$links.Count
  if ($links.Count -ne 1) { throw "Start menu entries: $($links.Count)" }
  $shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut($links[0].FullName)
  $report.menuTarget=[IO.Path]::GetFileName($shortcut.TargetPath)
  if($shortcut.TargetPath -ne $exe){ throw 'Wrong shortcut target' }
  Start-Process -FilePath $links[0].FullName -WindowStyle Normal
  $menu=Wait-ReadyDesktop $v18 $cold.Id
  $report.menuPID=$menu.Id
  Invoke-TestNode qa-rehearsal/next.mjs verify
  Close-TestDesktop $menu
  if ($env:SCENARIO -eq 'migrated'){
    $report.stage='old portable shortcut'
    Save-Report
    $previous=Join-Path $qa 'windows-upgrade-full/EduWork-ECNU/EduWork-Electron.exe'
    $stub=Start-Process -FilePath $previous -WindowStyle Normal -PassThru
    if (!$stub.WaitForExit(60000)) {throw 'Old portable did not exit after handoff'}
    $redirect=Wait-ReadyDesktop $v18 $menu.Id
    $report.redirectPID=$redirect.Id
    Invoke-TestNode qa-rehearsal/next.mjs verify
    Close-TestDesktop $redirect
  }
  $reg=@(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object {$_.DisplayName -eq 'EduWork@ECNU'})
  $report.uninstallCount=$reg.Count
  $report.version=$reg[0].DisplayVersion
  $report.cachedNext=(Get-FileHash "$cache/installer.exe").Hash -eq $hash18
  if (!$report.cachedNext -or $reg.Count -ne 1 -or $reg[0].DisplayVersion -notlike '0.4.18*') {throw 'Cache or app registration mismatch'}
  $report.stage='complete'
} finally {
  $diag=Get-Content -LiteralPath "$qa/update.out","$qa/update.err" -ErrorAction SilentlyContinue | Out-String
  $report.fallback=$diag.Contains('fallback to full download')
  $report.multiRejected=$diag.Contains('multipart/byteranges')
  $report.deltaAttempted=$diag.Contains('To download:')
  $report.startReceipt=Test-Path $launch
  $report.feedExists=Test-Path "$root/resources/app-update.yml"
  $report.hostStarted=Test-Path "$data/data/eduwork-chatecnu-electron/logs/desktop-host.log"
  $report.logErrors=@([regex]::Matches($diag,'ERR_[A-Z_]+|ECONNRESET|ECONNREFUSED|ETIMEDOUT|HTTP [45]\d\d|[a-zA-Z]+Error:') | ForEach-Object { $_.Value } | Select-Object -Unique -Last 10)
  $report.active=@(Get-Process -Name 'EduWork-Electron','EduWork@ECNU-Setup-*' -ErrorAction SilentlyContinue | Select-Object Id,ProcessName,MainWindowTitle,Responding)
  Save-Report
  Get-Content "$evidence/chain.json"
}
