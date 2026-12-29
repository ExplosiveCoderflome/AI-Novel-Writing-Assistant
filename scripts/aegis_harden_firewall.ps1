<#
.SYNOPSIS
  Read-only Windows Firewall exposure audit and reviewable UAC hardening script for Machine A.
  Default mode (-DryRun) inspects rules without changing anything.
  Use -Apply from an elevated (Administrator) PowerShell to back up and scope broad rules.
  Use -Rollback -BackupFile <path> from an elevated PowerShell to restore prior settings.
#>
param(
    [switch]$DryRun,
    [switch]$Apply,
    [switch]$Rollback,
    [string]$BackupFile = ""
)

$ErrorActionPreference = "Stop"

if ($Apply -and $Rollback) {
    Write-Error "Specify only one of -Apply or -Rollback."
    exit 2
}
if (-not $Apply -and -not $Rollback) {
    $DryRun = $true
}

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DataDir = Join-Path $RepoRoot ".ga-data"
$TargetPorts = @("11434", "3389", "445")
$AllowedRemote = @("100.64.0.0/10", "LocalSubnet")

function Get-TargetFirewallRules {
    $matched = @()
    Get-NetFirewallRule -Direction Inbound -Action Allow -ErrorAction SilentlyContinue | ForEach-Object {
        $pf = $_ | Get-NetFirewallPortFilter -ErrorAction SilentlyContinue
        if (-not $pf) { return }
        $lports = @($pf.LocalPort | ForEach-Object { [string]$_ })
        $hit = $false
        foreach ($p in $TargetPorts) {
            if ($lports -contains $p) { $hit = $true; break }
        }
        if (-not $hit) { return }
        $af = $_ | Get-NetFirewallAddressFilter -ErrorAction SilentlyContinue
        $matched += [pscustomobject]@{
            Name          = $_.Name
            DisplayName   = $_.DisplayName
            Enabled       = [string]$_.Enabled
            Profile       = [string]$_.Profile
            Protocol      = [string]$pf.Protocol
            LocalPort     = ($lports -join ",")
            RemoteAddress = if ($af) { (@($af.RemoteAddress) -join ",") } else { "Any" }
        }
    }
    return $matched
}

function Test-IsAdmin {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($id)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

Write-Output "=== Aegis Firewall Exposure Audit (Ports: 11434, 3389, 445) ==="
$rules = @(Get-TargetFirewallRules)
if ($rules.Count -eq 0) {
    Write-Output "No matching inbound Allow rules found for ports 11434, 3389, 445."
    exit 0
}

foreach ($r in $rules) {
    $action = "KEEP"
    if (($r.LocalPort -match "11434|3389") -and $r.Enabled -eq "True" -and (($r.Profile -match "Any|Public") -or ($r.RemoteAddress -eq "Any"))) {
        $action = "SCOPE -> Profile=Private; RemoteAddress=100.64.0.0/10,LocalSubnet"
    } elseif ($r.Name -eq "FPS-SMB-In-TCP" -and $r.Enabled -eq "True" -and ($r.Profile -match "Public")) {
        $action = "DISABLE Public SMB rule (keeps Private SMB intact)"
    }
    Write-Output ("  [{0}] Enabled={1} | Profile={2} | Port={3}/{4} | Remote={5} | {6} -> {7}" -f $r.Name, $r.Enabled, $r.Profile, $r.LocalPort, $r.Protocol, $r.RemoteAddress, $r.DisplayName, $action)
}

if ($DryRun) {
    Write-Output ""
    Write-Output "[DRY-RUN] No firewall rules were modified."
    Write-Output "To apply after review, run in an elevated (Administrator) PowerShell:"
    Write-Output "  powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Apply"
    Write-Output "Optional: also consider setting OLLAMA_HOST=127.0.0.1:11434 if remote Tailscale access to Ollama is not needed."
    exit 0
}

if (-not (Test-IsAdmin)) {
    Write-Error "Administrator privileges are required for -Apply or -Rollback. Re-run from an elevated PowerShell."
    exit 1
}

if ($Apply) {
    if (-not (Test-Path $DataDir)) {
        New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
    }
    $ts = (Get-Date).ToUniversalTime().ToString("yyyyMMdd_HHmmssZ")
    $backupPath = Join-Path $DataDir "firewall_backup_$ts.json"
    $rules | ConvertTo-Json -Depth 4 | Set-Content -Path $backupPath -Encoding UTF8
    Write-Output "Backed up current rules to: $backupPath"

    foreach ($r in $rules) {
        if (($r.LocalPort -match "11434|3389") -and $r.Enabled -eq "True" -and (($r.Profile -match "Any|Public") -or ($r.RemoteAddress -eq "Any"))) {
            Set-NetFirewallRule -Name $r.Name -Profile Private -RemoteAddress $AllowedRemote | Out-Null
            Write-Output "SCOPED: $($r.Name) ($($r.DisplayName))"
        } elseif ($r.Name -eq "FPS-SMB-In-TCP" -and $r.Enabled -eq "True" -and ($r.Profile -match "Public")) {
            Disable-NetFirewallRule -Name $r.Name | Out-Null
            Write-Output "DISABLED: $($r.Name) ($($r.DisplayName))"
        }
    }
    Write-Output "Apply complete. To roll back:"
    Write-Output "  powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Rollback -BackupFile `"$backupPath`""
    exit 0
}

if ($Rollback) {
    if ([string]::IsNullOrWhiteSpace($BackupFile) -or -not (Test-Path $BackupFile)) {
        Write-Error "Provide a valid -BackupFile path created by -Apply."
        exit 2
    }
    $saved = Get-Content -Path $BackupFile -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($r in @($saved)) {
        $origRemote = if ($r.RemoteAddress -and $r.RemoteAddress -ne "") { $r.RemoteAddress.Split(",") } else { @("Any") }
        $origProfile = if ($r.Profile -and $r.Profile -ne "") { $r.Profile } else { "Any" }
        Set-NetFirewallRule -Name $r.Name -Profile $origProfile -RemoteAddress $origRemote | Out-Null
        if ($r.Enabled -eq "True") {
            Enable-NetFirewallRule -Name $r.Name | Out-Null
        } else {
            Disable-NetFirewallRule -Name $r.Name | Out-Null
        }
        Write-Output "RESTORED: $($r.Name) ($($r.DisplayName))"
    }
    Write-Output "Rollback complete."
    exit 0
}
