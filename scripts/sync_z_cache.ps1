# Non-destructive local offline cache sync for Z:\ (Windows laptop SMB share).
# Strictly follows Constitution 1 (Zero Deletion): NEVER passes /MIR or /PURGE to robocopy.
param(
    [switch]$DryRun,
    [switch]$Status,
    [switch]$RebuildQA,
    [string]$SourceRoot = "Z:\",
    [string]$CacheRoot = "C:\Users\lilin\z-cache",
    [string]$LocalQaRoot = "C:\Users\lilin\qa",
    [string[]]$Projects = @()
)

$ErrorActionPreference = "Stop"
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$reposRoot = Join-Path $CacheRoot "repos"
$manifestPath = Join-Path $CacheRoot "cache_manifest.json"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Test-PathWithTimeout {
    param([string]$TargetPath, [int]$TimeoutMs = 2000)
    $ps = [PowerShell]::Create()
    try {
        [void]$ps.AddScript({
            param($p)
            try {
                if (-not [System.IO.Directory]::Exists($p)) { return $false }
                $null = [System.IO.Directory]::GetFileSystemEntries($p)
                return $true
            } catch {
                return $false
            }
        }).AddArgument($TargetPath)
        $handle = $ps.BeginInvoke()
        if ($handle.AsyncWaitHandle.WaitOne($TimeoutMs)) {
            $res = $ps.EndInvoke($handle)
            return [bool]($res | Select-Object -First 1)
        }
        return $false
    } catch {
        return $false
    } finally {
        $ps.Dispose()
    }
}

$zOnline = Test-PathWithTimeout -TargetPath $SourceRoot -TimeoutMs 2000

if ($Status) {
    $out = [ordered]@{
        ok = $true
        z_online = $zOnline
        cache_root = $CacheRoot
        manifest_exists = (Test-Path $manifestPath)
        qa_m5_ready = ((Test-Path (Join-Path $LocalQaRoot "packages\relman\internal\formal\lean_audit.go")) -and
                       (Test-Path (Join-Path $LocalQaRoot "packages\testagent\testagent\evidence\failure_classify.py")))
    }
    if (Test-Path $manifestPath) {
        $existing = Get-Content $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $out["manifest"] = $existing
    }
    Write-Output ($out | ConvertTo-Json -Depth 6)
    exit 0
}

if (-not $zOnline) {
    $offlineOut = [ordered]@{
        ok = $true
        z_online = $false
        skipped_offline = $true
        cache_root = $CacheRoot
        manifest_exists = (Test-Path $manifestPath)
        updated_utc = [DateTime]::UtcNow.ToString("o")
    }
    Write-Output ($offlineOut | ConvertTo-Json -Depth 4)
    exit 0
}

if (-not $DryRun) {
    New-Item -ItemType Directory -Force -Path $reposRoot | Out-Null
}

function Invoke-SafeMirror {
    param(
        [string]$Src,
        [string]$Dst,
        [string[]]$ExtraExcludeDirs = @()
    )
    $xd = @(
        "node_modules", ".venv", ".venv*", "venv", "venv*", "__pycache__",
        "target", "target-*", ".runtime", ".pytest_cache", ".mypy_cache",
        ".ruff_cache", ".cargo-target", ".tox", ".next", "*.egg-info",
        ".cache", "obj"
    ) + $ExtraExcludeDirs
    $claudeWorktrees = Join-Path $Src ".claude\worktrees"
    if (Test-Path $claudeWorktrees) {
        $xd += $claudeWorktrees
    }
    $rcArgs = @(
        $Src, $Dst,
        "/E", "/XO", "/FFT", "/R:1", "/W:1", "/MT:16",
        "/NFL", "/NDL", "/NJH", "/NJS", "/NP"
    )
    if ($DryRun) {
        $rcArgs += "/L"
    }
    $rcArgs += "/XD"
    $rcArgs += $xd
    & robocopy @rcArgs | Out-Null
    return [int]$LASTEXITCODE
}

$qaSrc = Join-Path $SourceRoot "QA"
$projectFilter = @()
if ($Projects.Count -gt 0) {
    $projectFilter = @($Projects | ForEach-Object { $_ -split "," } | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne "" })
}
$qaSyncRc = $null
if ((Test-Path $qaSrc) -and ($projectFilter.Count -eq 0 -or ($projectFilter | Where-Object { $_ -ieq "QA" }))) {
    [Console]::Error.WriteLine("[sync_z_cache] Syncing QA -> $LocalQaRoot ...")
    $qaSyncRc = Invoke-SafeMirror -Src $qaSrc -Dst $LocalQaRoot -ExtraExcludeDirs @("bin")
    [Console]::Error.WriteLine("[sync_z_cache] QA sync rc=$qaSyncRc")
}

$allDirs = @(Get-ChildItem -Path $SourceRoot -Directory -ErrorAction SilentlyContinue | Sort-Object Name)
if ($projectFilter.Count -gt 0) {
    $wanted = @{}
    foreach ($p in $projectFilter) { $wanted[$p.ToLowerInvariant()] = $true }
    $allDirs = @($allDirs | Where-Object { $wanted.ContainsKey($_.Name.ToLowerInvariant()) })
}

$repoRecords = @()
$syncedCount = 0
$failedCount = 0
if ($null -ne $qaSyncRc -and $qaSyncRc -gt 7) { $failedCount++ }

$idx = 0
foreach ($dir in $allDirs) {
    $idx++
    $name = $dir.Name
    $dst = Join-Path $reposRoot $name
    [Console]::Error.WriteLine("[sync_z_cache] ($idx/$($allDirs.Count)) $name ...")
    $rc = Invoke-SafeMirror -Src $dir.FullName -Dst $dst
    $ok = ($rc -ge 0 -and $rc -le 7)
    if ($ok) { $syncedCount++ } else { $failedCount++ }
    [Console]::Error.WriteLine("[sync_z_cache] ($idx/$($allDirs.Count)) $name rc=$rc")

    $hasGit = Test-Path (Join-Path $dst ".git")
    $gitHead = $null
    if ($hasGit -and (-not $DryRun)) {
        try {
            $h = (& git -C $dst rev-parse --short HEAD 2>$null | Out-String).Trim()
            if ($LASTEXITCODE -eq 0 -and $h) { $gitHead = $h }
        } catch {}
    }

    $repoRecords += [ordered]@{
        name = $name
        local_path = $dst
        has_git = $hasGit
        git_head = $gitHead
        robocopy_rc = $rc
        synced_utc = [DateTime]::UtcNow.ToString("o")
        status = $(if ($ok) { "ok" } else { "error" })
    }
}

$qaRebuilt = $false
$qaBuildError = $null
if ($RebuildQA -and (-not $DryRun)) {
    $prevEap = $ErrorActionPreference
    try {
        $ErrorActionPreference = "Continue"
        $qaBuildRoot = Join-Path $reposRoot "QA"
        if (-not (Test-Path (Join-Path $qaBuildRoot "packages\relman"))) {
            $qaBuildRoot = $LocalQaRoot
        }
        $relmanDir = Join-Path $qaBuildRoot "packages\relman"
        $localBinDir = "C:\Users\lilin\.local\bin"
        New-Item -ItemType Directory -Force -Path $localBinDir | Out-Null
        $relmanOut = Join-Path $localBinDir "relman.exe"
        Push-Location $relmanDir
        $oldCgo = $env:CGO_ENABLED
        $env:CGO_ENABLED = "0"
        $goOut = (& go build -buildvcs=false -trimpath -ldflags="-s -w" -o $relmanOut ./cmd/relman 2>&1 | Out-String).Trim()
        $goRc = $LASTEXITCODE
        $env:CGO_ENABLED = $oldCgo
        Pop-Location
        if ($goRc -ne 0) {
            throw "relman go build failed (exit $goRc): $goOut"
        }

        $testagentDir = Join-Path $qaBuildRoot "packages\testagent"
        $taPython = "C:\Users\lilin\AppData\Roaming\uv\tools\testagent\Scripts\python.exe"
        if ((Get-Process -Name testagent -ErrorAction SilentlyContinue) -and (Test-Path $taPython)) {
            $uvOut = (& uv pip install --python $taPython --force-reinstall $testagentDir 2>&1 | Out-String).Trim()
        } else {
            $uvOut = (& uv tool install --force $testagentDir 2>&1 | Out-String).Trim()
        }
        $uvRc = $LASTEXITCODE
        if ($uvRc -ne 0) {
            throw "testagent uv install failed (exit $uvRc): $uvOut"
        }
        $qaRebuilt = $true
    } catch {
        $qaBuildError = $_.Exception.Message
        $failedCount++
    } finally {
        $ErrorActionPreference = $prevEap
    }
}

$qaCheckRoot = if (Test-Path (Join-Path $reposRoot "QA\packages\relman")) { Join-Path $reposRoot "QA" } else { $LocalQaRoot }
$qaM5Ready = (Test-Path (Join-Path $qaCheckRoot "packages\relman\internal\formal\lean_audit.go")) -and
             (Test-Path (Join-Path $qaCheckRoot "packages\testagent\testagent\evidence\failure_classify.py"))

$manifest = [ordered]@{
    updated_utc = [DateTime]::UtcNow.ToString("o")
    z_online = $true
    dry_run = [bool]$DryRun
    source_root = $SourceRoot
    cache_root = $CacheRoot
    qa_local_root = $LocalQaRoot
    qa_sync_rc = $qaSyncRc
    qa_m5_ready = $qaM5Ready
    qa_rebuilt = $qaRebuilt
    qa_build_error = $qaBuildError
    repos_total = $allDirs.Count
    repos_synced = $syncedCount
    repos_failed = $failedCount
    repos = $repoRecords
}

$jsonText = $manifest | ConvertTo-Json -Depth 6
if (-not $DryRun) {
    [System.IO.File]::WriteAllText($manifestPath, $jsonText, $utf8NoBom)
}

$summary = [ordered]@{
    ok = ($failedCount -eq 0)
    z_online = $true
    dry_run = [bool]$DryRun
    cache_root = $CacheRoot
    manifest_path = $manifestPath
    repos_total = $allDirs.Count
    repos_synced = $syncedCount
    repos_failed = $failedCount
    qa_sync_rc = $qaSyncRc
    qa_m5_ready = $qaM5Ready
    qa_rebuilt = $qaRebuilt
    qa_build_error = $qaBuildError
}
Write-Output ($summary | ConvertTo-Json -Depth 4)
if ($failedCount -gt 0) { exit 1 }
exit 0
