$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') { throw 'Disposable hosted Windows runner required' }
$qa = Join-Path $env:RUNNER_TEMP 'transition-qa'
$src = Join-Path $qa 'windows-upgrade-full/EduWork-ECNU'
$evidence = Join-Path $qa 'evidence'
$version = '0.4.16-dev.20261210.1'
$expected = '51f632ee841201ddf1e0f7beebb6f2671c85d71b'
New-Item -ItemType Directory -Path $evidence -Force | Out-Null
$old = Join-Path $qa 'EduWork-ECNU-0.4.15-windows-x64-electron.zip'
& curl.exe -fsSL --retry 3 -o $old 'https://github.com/ECNU/EduWork-ECNU/releases/download/v0.4.15/EduWork-ECNU-0.4.15-windows-x64-electron.zip'
if ($LASTEXITCODE -ne 0 -or (Get-FileHash $old).Hash -ne 'd160845966321be24eba8380f11c113e80630fa74f0c58519d71af8827d77261') { throw 'Old release bytes mismatch' }
$tools = Join-Path $env:GITHUB_WORKSPACE 'qa-rehearsal'
Copy-Item "$tools/extract.py" "$qa/extract.py"
& python "$qa/extract.py" $old "$qa/windows-upgrade-full" "$evidence/old-source.json"
if ($LASTEXITCODE) {throw '0.4.15 original release verification failed'}
Write-Output 'Original 0.4.15 archive extracted and checked'
& node "$tools/edit-used-school-config.mjs" $src prepare-close
if ($LASTEXITCODE) {throw 'Could not prepare normal exit from 0.4.15'}
$oldApp=Start-Process -FilePath (Join-Path $src 'EduWork-Electron.exe') -PassThru
$deadline=(Get-Date).AddMinutes(5)
$journal=Join-Path $src 'data/configuration/state.json'
do {
  Start-Sleep -Seconds 2
  if($oldApp.HasExited){throw 'Original 0.4.15 exited before its school profile was ready'}
  try {$cfg=Get-Content -LiteralPath $journal -Raw -ErrorAction Stop | ConvertFrom-Json} catch {$cfg=$null}
  $oldApp.Refresh()
  $ready=$cfg.initialized -and $cfg.defaults.key -and !$cfg.trial -and $oldApp.MainWindowHandle -ne 0
} while (!$ready -and (Get-Date) -lt $deadline)
if (!$ready) {throw '0.4.15 did not commit the signed school configuration on first launch'}
@{version='0.4.15';pid=$oldApp.Id;revision=$cfg.defaults.revision;scope=$cfg.defaults.scope} | ConvertTo-Json | Set-Content "$evidence/old-startup.json"
if (!$oldApp.CloseMainWindow() -or !$oldApp.WaitForExit(60000)) {throw 'Original school desktop did not close normally'}
& node "$tools/edit-used-school-config.mjs" $src seed
if ($LASTEXITCODE) {throw 'Could not seed a personal preference on the initialized school profile'}
Copy-Item "$tools/seed-profile.mjs" "$qa/seed-profile.mjs"
Copy-Item "$tools/upgrade-session-fixture.mjs" "$qa/upgrade-session-fixture.mjs"
& node "$qa/seed-profile.mjs"
if ($LASTEXITCODE) {throw 'Could not seed synthetic data'}
$receipt = Get-Content "$qa/bridge/experimental-bridge.json" -Raw | ConvertFrom-Json
if ($receipt.kind -ne 'qa-experimental-ecnu-portable-bridge') {throw 'Expected a QA-only opt-in bridge'}
if ($receipt.coreCommit -ne $expected -or $receipt.editionCommit -ne '709ae3c156edc522fe5797d7e56919ab53c12cff' -or $receipt.version -ne $version -or $receipt.asset.name -ne "EduWork-ECNU-$version-windows-x64-electron.zip") {throw 'Bridge provenance mismatch'}
$zip=Join-Path "$qa/bridge" $receipt.asset.name
if ((Get-Item $zip).Length -ne $receipt.asset.bytes -or (Get-FileHash $zip).Hash -ne $receipt.asset.sha256) {throw 'Bridge digest mismatch'}
$state=Join-Path $src 'data/state/updates'
$download=Join-Path $state "downloads/$version"
New-Item -ItemType Directory -Path $download -Force | Out-Null
$staged=Join-Path $download $receipt.asset.name
New-Item -ItemType HardLink -Path $staged -Target $zip | Out-Null
$pending=Join-Path $state 'pending-update.json'
@{schemaVersion=1;version=$version;channel='development';flavor='offline';zipPath=$staged;sha256=$receipt.asset.sha256;installDir=$src;executableName='EduWork-Electron.exe';restartArgs=@();state='ready';installOnNextStart=$false;targetShell='electron';allowShellMigration=$true;createdAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -Encoding utf8NoBOM $pending
$env:CHATECNU_UPDATE_HELPER_HEADLESS='1'
$started = Get-Date
$run = Start-Process -FilePath "$qa/original-0415-updater.exe" -ArgumentList @('apply-update','--pending',('"' + $pending + '"'),'--pid','0') -WindowStyle Hidden -PassThru -RedirectStandardError "$evidence/updater.stderr.log" -RedirectStandardOutput "$evidence/updater.stdout.log"
# The updater intentionally leaves the newly launched desktop running. Wait for the updater PID only.
if (!$run.WaitForExit(900000)) {throw 'Original updater process has not exited after its health check window'}
if ($run.ExitCode -ne 0 -or (Test-Path $pending)) {throw "0.4.15 updater did not commit ($($run.ExitCode))"}
$app=Join-Path $src 'EduWork-Electron.exe'
$rows=@(Get-CimInstance Win32_Process -Filter "Name='EduWork-Electron.exe'" | Where-Object { $_.ExecutablePath -eq $app -and $_.CommandLine -match '--update-health-file' -and $_.CommandLine -notmatch '--type=' })
if ($rows.Count -ne 1) {throw 'Did not find the real first automatic relaunch'}
$id=$rows[0].ProcessId
$config=Get-Content "$src/resources/app/eduwork.desktop.json" -Raw | ConvertFrom-Json
if ($config.productVersion -ne $version -or $config.distribution -ne 'eduwork-chatecnu' -or $config.dataLayout -eq 'installed') {throw 'Wrong school portable binary after upgrade'}
@{old='0.4.15';bridge=$version;source=$expected;updaterExit=$run.ExitCode;relaunchPID=$id;committed=$true;seconds=((Get-Date)-$started).TotalSeconds;portableMigration=($config.portableMigration -eq $true)} | ConvertTo-Json | Set-Content "$evidence/portable.json"
# Normal WM_CLOSE to the exact disposable bridge process. The synthetic configuration selects Exit.
$desktop=Get-Process -Id $id
for ($i=0;$i -lt 30 -and !$desktop.HasExited;$i++) {
  $desktop.Refresh()
  if ($desktop.MainWindowHandle -ne 0 -and $desktop.CloseMainWindow()) {break}
  Start-Sleep -Seconds 2
}
if (!$desktop.WaitForExit(60000)) {throw 'Bridge did not exit normally'}
