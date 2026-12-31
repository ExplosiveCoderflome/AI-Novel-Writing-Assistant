param(
    [ValidateSet("control-room", "url")]
    [string]$Mode = "control-room",
    [string]$TargetUrl = "",
    [int]$Port = 18799,
    [int]$DurationSec = 30,
    [string]$Spec = "",
    [switch]$ShrinkOnFailure
)

$ErrorActionPreference = "Stop"
$RepoRoot = "C:\Users\lilin\GeneralAgent"
$DaemonExe = Join-Path $RepoRoot "target\release\ga-daemon.exe"
$BridgeScriptWsl = "/mnt/c/Users/lilin/GeneralAgent/tools/bombadil/wsl_loopback_bridge.py"
$SpecsDirWsl = "/mnt/c/Users/lilin/GeneralAgent/tools/bombadil/specs"

function Convert-WinToWslPath([string]$WinPath) {
    $full = [System.IO.Path]::GetFullPath($WinPath)
    $drive = $full.Substring(0, 1).ToLowerInvariant()
    $rest = $full.Substring(2).Replace("\", "/")
    return "/mnt/$drive$rest"
}

$bridgePort = 0
if ($Mode -eq "url" -and [string]::IsNullOrWhiteSpace($TargetUrl)) {
    throw "-TargetUrl is required when -Mode url"
}
if ($Mode -eq "control-room") {
    if (-not (Test-Path $DaemonExe)) {
        throw "ga-daemon.exe not found at $DaemonExe"
    }
    $effectiveUrl = "http://127.0.0.1:$Port/"
    $bridgePort = $Port
    $specName = if ([string]::IsNullOrWhiteSpace($Spec)) { "control_room.ts" } else { $Spec }
} else {
    $effectiveUrl = $TargetUrl
    $uri = [System.Uri]$TargetUrl
    $bridgePort = if ($uri.Host -in @("127.0.0.1", "localhost")) { $uri.Port } else { 0 }
    $specName = if ([string]::IsNullOrWhiteSpace($Spec)) { "generic_web.ts" } else { $Spec }
}

$stamp = (Get-Date).ToUniversalTime().ToString("yyyyMMdd_HHmmssZ")
$runId = "run_$stamp"
$runsBase = Join-Path $RepoRoot ".ga-data\bombadil-runs"
$runDir = Join-Path $runsBase $runId
New-Item -ItemType Directory -Force -Path $runDir | Out-Null
$runDirWsl = Convert-WinToWslPath $runDir
$logPath = Join-Path $runDir "bombadil.log"
$tracePathWsl = "/out/trace.bin"
$bridgePidWsl = "/tmp/ga_bombadil_bridge_$stamp.pid"
$bridgeLogWsl = "/tmp/ga_bombadil_bridge_$stamp.log"

$daemonProc = $null
$bridgeProc = $null
$exitCode = 1

try {
    if ($Mode -eq "control-room") {
        $ephemeralData = Join-Path $runDir "ephemeral-data"
        $ephemeralBackups = Join-Path $runDir "ephemeral-backups"
        New-Item -ItemType Directory -Force -Path $ephemeralData, $ephemeralBackups | Out-Null
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = $DaemonExe
        $psi.Arguments = "serve --repo-root `"$RepoRoot`" --data-dir `"$ephemeralData`" --listen 127.0.0.1:$Port"
        $psi.UseShellExecute = $false
        $psi.CreateNoWindow = $true
        $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
        $psi.EnvironmentVariables["GA_ISOLATED_TEST_MODE"] = "1"
        $psi.EnvironmentVariables["GA_BACKUP_DIR"] = $ephemeralBackups
        $psi.EnvironmentVariables["GA_GATEWAY_NOTIFY_URL"] = "http://127.0.0.1:1/disabled-in-fuzz"
        $daemonProc = [System.Diagnostics.Process]::Start($psi)
        $ready = $false
        for ($i = 0; $i -lt 40; $i++) {
            try {
                $h = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2
                if ($h.ok -eq $true) { $ready = $true; break }
            } catch {}
            Start-Sleep -Milliseconds 250
        }
        if (-not $ready) {
            throw "Ephemeral ga-daemon failed to become healthy on 127.0.0.1:$Port"
        }
    }

    if ($bridgePort -gt 0) {
        $bridgeArgs = @("-d", "Ubuntu", "--", "python3", $BridgeScriptWsl, "--listen-port", "$bridgePort", "--target-host", "127.0.0.1", "--target-port", "$bridgePort")
        $bridgeProc = Start-Process -FilePath "wsl.exe" -ArgumentList $bridgeArgs -WindowStyle Hidden -PassThru
        Write-Host "BRIDGE_PID: $($bridgeProc.Id) (127.0.0.1:$bridgePort)"
        $probeOk = $false
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
            for ($i = 0; $i -lt 30; $i++) {
                wsl -d Ubuntu -- curl -sf --max-time 2 "http://127.0.0.1:$bridgePort/" > $null 2>&1
                if ($LASTEXITCODE -eq 0) { $probeOk = $true; break }
                Start-Sleep -Milliseconds 250
            }
        } finally {
            $ErrorActionPreference = $prevEap
        }
        if (-not $probeOk) {
            throw "WSL2 loopback bridge failed health probe on 127.0.0.1:$bridgePort"
        }
    }

    $specArg = if ($specName.StartsWith("/")) { $specName } else { "/opt/bombadil/specs/$specName" }
    $dockerArgs = @(
        "run", "--rm",
        "--network", "host",
        "--shm-size=1g",
        "-v", "${SpecsDirWsl}:/opt/bombadil/specs:ro",
        "-v", "${runDirWsl}:/out",
        "ga-bombadil-runner:latest",
        "bombadil", "browser", "test",
        "--headless",
        "--no-sandbox",
        "--instrument-javascript=",
        "--time-limit", "${DurationSec}s",
        "--output-path", $tracePathWsl,
        "--output-path-overwrite",
        $effectiveUrl,
        $specArg
    )

    Write-Host "=== Running Bombadil ($Mode, ${DurationSec}s) -> $effectiveUrl ==="
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $output = wsl -d Ubuntu -- docker @dockerArgs 2>&1
        $exitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($logPath, ($output -join "`n") + "`n", $utf8NoBom)
    Write-Host ($output -join "`n")

    $traceWinPath = Join-Path $runDir "trace.bin"
    if (($exitCode -eq 2) -and (Test-Path $traceWinPath)) {
        $summaryPath = Join-Path $runDir "violation_summary.txt"
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
            $traceLines = wsl -d Ubuntu -- docker run --rm -v "${runDirWsl}:/out" ga-bombadil-runner:latest bombadil trace --json /out/trace.bin 2>&1
            $summary = @("=== Bombadil Violation Trace Summary ===", "ExitCode: $exitCode", "Target: $effectiveUrl", "StatesJSON:")
            $summary += ($traceLines | Select-Object -Last 60)
            if ($ShrinkOnFailure) {
                Write-Host "=== Attempting experimental trace shrink ==="
                $shrinkOut = wsl -d Ubuntu -- docker run --rm --network host --shm-size=1g -v "${SpecsDirWsl}:/opt/bombadil/specs:ro" -v "${runDirWsl}:/out" ga-bombadil-runner:latest bombadil browser shrink --headless --no-sandbox --trace /out/trace.bin --output-path /out/trace_shrunk.bin --output-path-overwrite --time-limit 30s $effectiveUrl $specArg 2>&1
                $summary += ""
                $summary += "=== Shrink Output ==="
                $summary += $shrinkOut
            }
        } finally {
            $ErrorActionPreference = $prevEap
        }
        [System.IO.File]::WriteAllText($summaryPath, ($summary -join "`n") + "`n", $utf8NoBom)
        Write-Host "VIOLATION_SUMMARY: $summaryPath"
    }
} finally {
    if ($bridgePort -gt 0 -and $null -ne $bridgeProc) {
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        wsl -d Ubuntu -- bash -lc "pkill -f 'wsl_loopback_bridge.py --listen-port $bridgePort' 2>/dev/null || true" > $null 2>&1
        $ErrorActionPreference = $prevEap
        if (-not $bridgeProc.HasExited) {
            Stop-Process -Id $bridgeProc.Id -Force -ErrorAction SilentlyContinue
        }
    }
    if ($null -ne $daemonProc -and -not $daemonProc.HasExited) {
        Stop-Process -Id $daemonProc.Id -Force -ErrorAction SilentlyContinue
    }
}

Write-Host "=== Bombadil Run Complete ==="
Write-Host "RunDir:   $runDir"
Write-Host "Log:      $logPath"
Write-Host "Trace:    $(Join-Path $runDir 'trace.bin')"
Write-Host "ExitCode: $exitCode"
exit $exitCode
