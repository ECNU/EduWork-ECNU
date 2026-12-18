param(
    [Parameter(Mandatory)][ValidateSet('cancel', 'accept')][string]$Action,
    [Parameter(Mandatory)][string]$Installer
)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_REPOSITORY -ne 'ECNU/EduWork-ECNU') {
    throw 'Only run on a disposable school GitHub runner'
}

# Scope every action to the native confirmation helper launched by this
# exact Setup. No keyboard input, focus switching or generic dialog handling.
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class MigrationDialog {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern IntPtr FindWindow(string cls, string caption);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr window, int id);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
}
'@
$limit = [DateTime]::UtcNow.AddSeconds(100)
do {
    Start-Sleep -Milliseconds 200
    $dialog = [MigrationDialog]::FindWindow('#32770', '升级到标准安装版？')
    if ($dialog -eq [IntPtr]::Zero -or ![MigrationDialog]::IsWindowVisible($dialog)) { continue }
    [uint32]$ownerId = 0
    $null = [MigrationDialog]::GetWindowThreadProcessId($dialog, [ref]$ownerId)
    $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$ownerId"
    if ($owner.Name -ne 'EduWork-Updater.exe' -or
        !$owner.CommandLine.Contains('portable-migration confirm-install eduwork-chatecnu ') -or
        !$owner.CommandLine.Contains($Installer, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected owner of upgrade confirmation' }
    $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($owner.ParentProcessId)"
    # Some nsExec builds place a console stub between Setup and the helper.
    if ($parent -and $parent.ExecutablePath -ne $Installer) {
        $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($parent.ParentProcessId)"
    }
    if ($parent.ExecutablePath -ne $Installer) { throw 'Upgrade confirmation not launched by the expected installer' }
    $cancel = [MigrationDialog]::GetDlgItem($dialog, 2)
    $accept = [MigrationDialog]::GetDlgItem($dialog, 1)
    if ($cancel -eq [IntPtr]::Zero -or $accept -eq [IntPtr]::Zero) { continue }
    # DM_GETDEFID. Wait through initialization, then require IDCANCEL.
    $default = [MigrationDialog]::SendMessage($dialog, 0x400, [IntPtr]::Zero, [IntPtr]::Zero).ToInt64()
    if (($default -band 0xffff) -ne 2) { throw 'Expected Cancel as default' }
    $choice = if ($Action -eq 'cancel') { 2 } else { 1 }
    $button = [MigrationDialog]::GetDlgItem($dialog, $choice)
    if (![MigrationDialog]::PostMessage($dialog, 0x111, [IntPtr]$choice, $button)) { throw 'WM_COMMAND failed' }
    exit 0
} while ([DateTime]::UtcNow -lt $limit)
throw 'Expected the real NSIS portable upgrade confirmation'
