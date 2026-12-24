#Requires -Version 7.0
param([Parameter(Mandatory)][string]$CoreRoot,[Parameter(Mandatory)][string]$EditionRoot,[Parameter(Mandatory)][string]$Product)
$ErrorActionPreference='Stop';$PSNativeCommandUseErrorActionPreference=$true
$identity=Get-Content -LiteralPath (Join-Path $Product 'assembly.json') -Raw | ConvertFrom-Json
$env:EDUWORK_CORE_ROOT=$CoreRoot
$env:EDUWORK_TEST_RUNTIME=Join-Path $Product 'd'
$env:EDUWORK_TEST_DSH_VERSION=$identity.dshVersion
$env:DSH_OIDC_PACKAGE_ROOT=Join-Path $env:EDUWORK_TEST_RUNTIME 'node_modules/@eduwork/dsh-oidc'
$env:ECNU_ACCOUNT_PACKAGE_ROOT=Join-Path $env:EDUWORK_TEST_RUNTIME 'node_modules/@chatecnu-work/dsh-ecnu-account-resources'
Push-Location $EditionRoot
try {
    Push-Location edition/adapters/ui
    try { npm ci --ignore-scripts --no-audit --no-fund } finally { Pop-Location }
    node edition/adapters/ui/build.mjs --runtime $env:EDUWORK_TEST_RUNTIME --check
    node --test (Join-Path $CoreRoot 'dsh-plugins/browser-upstream/test/session-startup.test.mjs')
    node --import ./edition/test/runtime-resolver.mjs --test edition/plugins/ecnu-feedback/test/*.test.mjs
    node --import ./edition/test/runtime-resolver.mjs --test edition/plugins/ecnu-cloud/test/*.test.mjs
    node --import ./edition/test/runtime-resolver.mjs --test edition/plugins/ecnu-platform/test/*.test.mjs
    node --import ./edition/test/runtime-resolver.mjs --test edition/plugins/ecnu-aiconsole/test/*.test.mjs
    node --test edition/plugins/tool-ecnu-music/test/core.test.mjs edition/plugins/tool-ecnu-music/test/download.test.mjs edition/plugins/tool-ecnu-music/test/library.test.mjs edition/plugins/tool-ecnu-music/test/score.test.mjs edition/plugins/tool-ecnu-music/test/song.test.mjs edition/plugins/tool-ecnu-music/test/timeline.test.mjs edition/plugins/tool-ecnu-music/test/preview-server.test.mjs edition/plugins/tool-ecnu-music/test/reading.test.mjs edition/plugins/tool-ecnu-music/test/media-delivery.test.mjs edition/plugins/tool-ecnu-music/test/notation.test.mjs
    node --import ./edition/test/runtime-resolver.mjs --test edition/plugins/tool-ecnu-music/test/mounted.test.mjs edition/plugins/tool-ecnu-music/test/runtime.test.mjs
    node --import ./edition/test/runtime-resolver.mjs --test edition/test/*.test.mjs edition/plugins/chatecnu-active-heartbeat/test/*.test.mjs edition/plugins/ecnu-account-resources/test/*.test.mjs edition/plugins/provider-vision-fallback/test/*.test.js edition/plugins/provider-vision-fallback/test/*.test.mjs edition/plugins/tool-ecnu-campus-search/test/*.test.js edition/plugins/tool-ecnu-campus-search/test/*.test.mjs
} finally { Pop-Location }
