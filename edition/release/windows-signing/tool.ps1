param(
  [Parameter(Mandatory)][ValidateSet('digest','sign','ingest','verify','inventory')][string]$Mode,
  [Parameter(Mandatory)][string]$Job
)
$ErrorActionPreference = 'Stop'
$jobData = Get-Content -LiteralPath $Job -Raw | ConvertFrom-Json
$tools = @(Get-ChildItem -Path "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" -ErrorAction Stop | Sort-Object { [version]$_.Directory.Parent.Name } -Descending)
if (!$tools.Count) { throw 'Windows SDK SignTool is required' }
$signTool = $tools[0].FullName
$toolSignature = Get-AuthenticodeSignature -LiteralPath $signTool
if ($toolSignature.Status -ne 'Valid' -or $toolSignature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { throw 'Untrusted SignTool' }
function Invoke-SignTool([string[]]$Arguments) {
  & $signTool @Arguments
  if ($LASTEXITCODE -ne 0) { throw "SignTool failed ($LASTEXITCODE)" }
}
if ($Mode -eq 'inventory') {
  . "$PSScriptRoot/pe.ps1"
  $rows = @(Get-ChildItem -LiteralPath $jobData.root -File -Recurse | Where-Object { $_.Extension -in @('.exe','.dll','.node','.pyd','.sys','.ocx','.scr','.com') -and [IO.Path]::GetRelativePath($jobData.root,$_.FullName).Replace('\','/') -notin $jobData.exclude } | Where-Object { Test-WindowsPE $_.FullName } | ForEach-Object {
    $signature = Get-AuthenticodeSignature -LiteralPath $_.FullName
    if ($signature.Status -notin @('Valid','NotSigned')) { throw "Invalid existing signature: $($_.FullName): $($signature.Status)" }
    [pscustomobject]@{path=[IO.Path]::GetRelativePath($jobData.root,$_.FullName).Replace('\','/'); sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(); status=[string]$signature.Status; thumbprint=$signature.SignerCertificate.Thumbprint}
  })
  ConvertTo-Json -InputObject $rows -Depth 6 | Set-Content -LiteralPath $jobData.output -Encoding utf8NoBOM
  exit 0
}
$policy = $jobData.policy
if ($Mode -eq 'digest') {
  if ((Get-AuthenticodeSignature -LiteralPath $jobData.file).Status -ne 'NotSigned') { throw 'Digest generation only accepts unsigned institution-owned files' }
  if ($env:GITHUB_ACTIONS -eq 'true') {
    $matches = @(Get-ChildItem Cert:\CurrentUser\My,Cert:\LocalMachine\My | Where-Object { $_.Thumbprint -eq $policy.thumbprint -and $_.HasPrivateKey })
    if ($matches.Count) { throw 'Hosted digest generation must not have the signing private key' }
  }
  Invoke-SignTool @('sign','/dg',$jobData.directory,'/fd','SHA256','/f',$jobData.certificate,$jobData.file)
} elseif ($Mode -eq 'sign') {
  if ($env:GITHUB_ACTIONS -eq 'true') { throw 'Hardware signing is local only' }
  $cert = Get-Item -LiteralPath ("Cert:\CurrentUser\My\" + $policy.thumbprint)
  if (!$cert.HasPrivateKey -or $cert.Subject -cne $policy.subject -or $cert.NotAfter -le (Get-Date) -or $cert.NotBefore -gt (Get-Date)) { throw 'Signing certificate does not match policy or is not current' }
  # The provider handles any PIN prompt. No PIN or password is an input here.
  $ids = @($jobData.ids)
  if (!$ids.Count -or $ids.Count -gt 256 -or @($ids | Sort-Object -Unique).Count -ne $ids.Count) { throw 'Invalid digest batch' }
  $files = foreach ($id in $ids) {
    if ($id -cnotmatch '\A[0-9a-f]{32}\z') { throw 'Invalid digest ID' }
    $file = "$id.dig"
    $path = Join-Path $jobData.directory $file
    $item = Get-Item -LiteralPath $path -ErrorAction Stop
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or (Test-Path -LiteralPath "$path.signed")) { throw 'Unexpected digest file' }
    $file
  }
  # Keep the provider UI interactive. Do not start a new process per target or
  # retry on cancellation. The provider alone controls PIN and session lifetime.
  Push-Location -LiteralPath $jobData.directory
  try {
    & $signTool sign /ds /fd SHA256 /s My /sha1 $policy.thumbprint @files 2>&1 | ForEach-Object {
      if ("$_" -match 'SignTool Error|0x800704c7') { throw "SignTool stopped: $_" }
      Write-Output $_
    }
    if ($LASTEXITCODE -ne 0) { throw "SignTool failed ($LASTEXITCODE)" }
  } finally {
    Pop-Location
  }
} elseif ($Mode -eq 'ingest') {
  Invoke-SignTool @('sign','/di',$jobData.directory,$jobData.file)
  Invoke-SignTool @('timestamp','/tr',$policy.timestampURL,'/td','SHA256',$jobData.file)
}
if ($Mode -in @('verify','ingest')) {
  Invoke-SignTool @('verify','/pa','/all','/v','/tw',$jobData.file)
  $signature = Get-AuthenticodeSignature -LiteralPath $jobData.file
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -cne $policy.thumbprint -or $signature.SignerCertificate.Subject -cne $policy.subject -or !$signature.TimeStamperCertificate) { throw 'Expected signer and timestamp required' }
  if (@($signature.SignerCertificate.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' } | ForEach-Object { $_.EnhancedKeyUsages } | Where-Object Value -eq '1.3.6.1.5.5.7.3.3').Count -eq 0) { throw 'Code Signing EKU required' }
  [pscustomobject]@{status='Valid';thumbprint=$signature.SignerCertificate.Thumbprint;subject=$signature.SignerCertificate.Subject;timestampThumbprint=$signature.TimeStamperCertificate.Thumbprint;sha256=(Get-FileHash -LiteralPath $jobData.file -Algorithm SHA256).Hash.ToLowerInvariant();bytes=(Get-Item -LiteralPath $jobData.file).Length} | ConvertTo-Json | Set-Content -LiteralPath $jobData.output -Encoding utf8NoBOM
}
