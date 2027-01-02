<#
.SYNOPSIS
  Safe Machine B (GitHub Account B) reviewer and applier for GeneralAgent `.ga-proposals/` bundles.

.DESCRIPTION
  Verifies canonical LF-normalized bundle_sha256, checks git clean tree and base_head_sha CAS,
  applies changes on a new branch `feat/rsi-<proposal_id>` under the local Account B identity,
  optionally runs verify_cmd.txt, and atomically records `decision.json` (merged | rejected |
  superseded_drift). NEVER runs `git push`.
  Strictly PowerShell 5.1 compatible, UTF-8 without BOM.
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$RepoRoot,
    [string]$ProposalId = "",
    [switch]$ListOnly,
    [switch]$DryRun,
    [string]$RejectReason = "",
    [switch]$SkipVerify
)

$ErrorActionPreference = "Stop"
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Read-Utf8Normalized {
    param([string]$FilePath)
    $bytes = [System.IO.File]::ReadAllBytes($FilePath)
    $text = $utf8NoBom.GetString($bytes)
    if ($text.Length -gt 0 -and $text[0] -eq [char]0xFEFF) {
        $text = $text.Substring(1)
    }
    return $text.Replace("`r`n", "`n")
}

function Get-BundleSha256 {
    param([string]$BundleDir)
    $p = Read-Utf8Normalized (Join-Path $BundleDir "changes.patch")
    $c = Read-Utf8Normalized (Join-Path $BundleDir "APPLY_CHECKLIST.md")
    $v = Read-Utf8Normalized (Join-Path $BundleDir "verify_cmd.txt")
    $canonical = "changes.patch`n" + $p + "`nAPPLY_CHECKLIST.md`n" + $c + "`nverify_cmd.txt`n" + $v
    $data = $utf8NoBom.GetBytes($canonical)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hashBytes = $sha.ComputeHash($data)
        return ([System.BitConverter]::ToString($hashBytes)).Replace("-", "").ToLowerInvariant()
    } finally {
        $sha.Dispose()
    }
}

function Write-DecisionAtomic {
    param(
        [string]$BundleDir,
        [string]$PropId,
        [string]$RepoId,
        [string]$Status,
        [string]$Reason,
        [string]$MergedSha
    )
    $dec = [ordered]@{
        proposal_id       = $PropId
        repo_id           = $RepoId
        status            = $Status
        reviewer_reason   = $Reason
        merged_commit_sha = $null
        decided_at_utc    = [DateTime]::UtcNow.ToString("o")
        account_zone      = "account_b"
    }
    if ($MergedSha -and $MergedSha.Trim() -ne "") {
        $dec["merged_commit_sha"] = $MergedSha.Trim()
    }
    $json = $dec | ConvertTo-Json -Depth 4
    $tmpPath = Join-Path $BundleDir "decision.json.tmp"
    $finalPath = Join-Path $BundleDir "decision.json"
    [System.IO.File]::WriteAllText($tmpPath, $json, $utf8NoBom)
    Move-Item -Path $tmpPath -Destination $finalPath -Force
    return $finalPath
}

if (-not (Test-Path $RepoRoot)) {
    throw "RepoRoot not found: $RepoRoot"
}

$proposalsDir = Join-Path $RepoRoot ".ga-proposals"
if (-not (Test-Path $proposalsDir)) {
    Write-Output "No .ga-proposals directory found under $RepoRoot"
    exit 0
}

$pending = @()
$dirs = Get-ChildItem -Path $proposalsDir -Directory | Sort-Object Name
foreach ($d in $dirs) {
    $manPath = Join-Path $d.FullName "manifest.json"
    $decPath = Join-Path $d.FullName "decision.json"
    if ((Test-Path $manPath) -and (-not (Test-Path $decPath))) {
        $pending += $d
    }
}

if ($ListOnly) {
    $rows = @()
    foreach ($d in $pending) {
        $m = (Read-Utf8Normalized (Join-Path $d.FullName "manifest.json")) | ConvertFrom-Json
        $rows += [ordered]@{
            proposal_id   = $m.proposal_id
            repo_id       = $m.repo_id
            base_head_sha = $m.base_head_sha
            summary       = $m.summary
            bundle_sha256 = $m.bundle_sha256
        }
    }
    Write-Output ($rows | ConvertTo-Json -Depth 4)
    exit 0
}

if ($pending.Count -eq 0) {
    Write-Output "No pending proposals under $proposalsDir"
    exit 0
}

$targetDir = $null
if ($ProposalId -and $ProposalId.Trim() -ne "") {
    $candidate = Join-Path $proposalsDir $ProposalId.Trim()
    if (-not (Test-Path (Join-Path $candidate "manifest.json"))) {
        throw "Proposal manifest not found: $candidate"
    }
    if (Test-Path (Join-Path $candidate "decision.json")) {
        throw "Proposal '$ProposalId' already has decision.json"
    }
    $targetDir = Get-Item $candidate
} else {
    $targetDir = $pending[$pending.Count - 1]
}

$manifest = (Read-Utf8Normalized (Join-Path $targetDir.FullName "manifest.json")) | ConvertFrom-Json
$expectedSha = [string]$manifest.bundle_sha256
$actualSha = Get-BundleSha256 -BundleDir $targetDir.FullName
if ($actualSha -ne $expectedSha.ToLowerInvariant()) {
    throw "bundle_sha256 mismatch for '$($manifest.proposal_id)': expected $expectedSha, got $actualSha"
}

if ($RejectReason -and $RejectReason.Trim() -ne "") {
    $decFile = Write-DecisionAtomic -BundleDir $targetDir.FullName -PropId $manifest.proposal_id -RepoId $manifest.repo_id -Status "rejected" -Reason $RejectReason.Trim() -MergedSha ""
    Write-Output "Recorded rejection: $decFile"
    exit 0
}

$statusLines = (& git -C $RepoRoot status --porcelain -- . ':(exclude).ga-proposals' ':(exclude).runner' 2>&1)
if ($LASTEXITCODE -ne 0) {
    throw "git status failed on $RepoRoot"
}
$dirtyText = ($statusLines | Out-String).Trim()
if ($dirtyText -ne "") {
    throw "Refusing to apply proposal onto dirty working tree in $RepoRoot. Commit or stash local changes first."
}

$currentHead = (& git -C $RepoRoot rev-parse HEAD | Out-String).Trim()
$patchPath = Join-Path $targetDir.FullName "changes.patch"
$baseSha = [string]$manifest.base_head_sha
$headMatches = ($baseSha -eq "" -or $currentHead.StartsWith($baseSha, [System.StringComparison]::OrdinalIgnoreCase) -or $baseSha.StartsWith($currentHead, [System.StringComparison]::OrdinalIgnoreCase))

if (-not $headMatches) {
    & git -C $RepoRoot apply --check --3way $patchPath 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        if ($DryRun) {
            Write-Output "DRY-RUN: base_head_sha drift ($baseSha vs $currentHead) and 3-way check failed -> would record superseded_drift"
            exit 2
        }
        $decFile = Write-DecisionAtomic -BundleDir $targetDir.FullName -PropId $manifest.proposal_id -RepoId $manifest.repo_id -Status "superseded_drift" -Reason "HEAD drifted from $baseSha to $currentHead and 3-way patch check failed" -MergedSha ""
        Write-Output "HEAD drifted; recorded superseded_drift: $decFile"
        exit 2
    }
    Write-Output "NOTE: HEAD drifted ($baseSha -> $currentHead) but 3-way patch check succeeded."
}

& git -C $RepoRoot apply --check $patchPath 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw "git apply --check failed for $patchPath"
}

if ($DryRun) {
    Write-Output "DRY-RUN OK: proposal '$($manifest.proposal_id)' verified (bundle_sha256=$actualSha, head=$currentHead, clean=true)"
    exit 0
}

$branchName = "feat/rsi-$($manifest.proposal_id)"
& git -C $RepoRoot checkout -b $branchName
if ($LASTEXITCODE -ne 0) {
    throw "Failed to create branch $branchName"
}

& git -C $RepoRoot apply $patchPath
if ($LASTEXITCODE -ne 0) {
    throw "git apply failed on branch $branchName"
}

if (-not $SkipVerify) {
    $verifyCmd = (Read-Utf8Normalized (Join-Path $targetDir.FullName "verify_cmd.txt")).Trim()
    if ($verifyCmd -ne "") {
        Write-Output "Running verify command: $verifyCmd"
        Push-Location $RepoRoot
        try {
            Invoke-Expression $verifyCmd
            if ($LASTEXITCODE -ne 0) {
                throw "Verification command failed with exit code $LASTEXITCODE"
            }
        } finally {
            Pop-Location
        }
    }
}

$decFile = Write-DecisionAtomic -BundleDir $targetDir.FullName -PropId $manifest.proposal_id -RepoId $manifest.repo_id -Status "merged" -Reason "Applied on branch $branchName under Account B review" -MergedSha ""
Write-Output "Proposal applied on branch '$branchName'. Decision recorded: $decFile"
Write-Output "REMINDER: Review 'git diff', commit under Account B, and push manually if desired (this script NEVER runs git push)."
