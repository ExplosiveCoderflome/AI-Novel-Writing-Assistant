<#
.SYNOPSIS
  Machine B (GitHub Account B) automated drop-box watcher for GeneralAgent `.ga-proposals/`.

.DESCRIPTION
  Polls one or more local Account B repository roots for pending `.ga-proposals/<id>/` bundles.
  For each pending bundle, verifies canonical LF-normalized bundle_sha256, checks base_head_sha,
  creates an isolated temporary git worktree (NEVER touching the active working tree or `main`),
  applies changes.patch, runs verify_cmd.txt inside the worktree, and:
    - On verification failure: removes temp worktree/branch and records decision.json (`rejected`).
    - On verification success with `-AutoCommitBranch`: commits onto `feat/rsi-<id>` under the
      local Account B identity, removes temp worktree (keeping branch for review), and records
      decision.json (`merged`, `merged_commit_sha`).
  NEVER merges to `main` and NEVER runs `git push`.
  Strictly PowerShell 5.1 compatible, UTF-8 without BOM.
#>
param(
    [Parameter(Mandatory = $true)]
    [string[]]$RepoRoots,
    [switch]$Once,
    [int]$PollSeconds = 60,
    [switch]$AutoCommitBranch,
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
}

function Invoke-GitQuiet {
    param([string[]]$GitArgs)
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $out = & git @GitArgs 2>&1
        return [pscustomobject]@{
            ExitCode = [int]$LASTEXITCODE
            Output   = ($out | Out-String).Trim()
        }
    } finally {
        $ErrorActionPreference = $prev
    }
}

function Remove-TempWorktree {
    param([string]$RepoRoot, [string]$WorktreePath)
    if (Test-Path $WorktreePath) {
        [void](Invoke-GitQuiet @("-C", $RepoRoot, "worktree", "remove", "--force", $WorktreePath))
        if (Test-Path $WorktreePath) {
            Remove-Item -Path $WorktreePath -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    [void](Invoke-GitQuiet @("-C", $RepoRoot, "worktree", "prune"))
}

function Process-OneProposal {
    param([string]$RepoRoot, [System.IO.DirectoryInfo]$BundleDir)
    $manifestPath = Join-Path $BundleDir.FullName "manifest.json"
    $manifest = (Read-Utf8Normalized $manifestPath) | ConvertFrom-Json
    $propId = [string]$manifest.proposal_id
    $repoId = [string]$manifest.repo_id
    $expectedSha = ([string]$manifest.bundle_sha256).ToLowerInvariant()
    $actualSha = Get-BundleSha256 -BundleDir $BundleDir.FullName

    if ($actualSha -ne $expectedSha) {
        Write-DecisionAtomic -BundleDir $BundleDir.FullName -PropId $propId -RepoId $repoId -Status "rejected" -Reason "bundle_sha256 mismatch" -MergedSha ""
        Write-Output "[WATCH] REJECTED $propId (bundle_sha256 mismatch)"
        return
    }

    $headRes = Invoke-GitQuiet @("-C", $RepoRoot, "rev-parse", "HEAD")
    $currentHead = $headRes.Output
    if ($headRes.ExitCode -ne 0) {
        Write-Output "[WATCH] SKIP $propId (git rev-parse failed in $RepoRoot)"
        return
    }

    $patchPath = Join-Path $BundleDir.FullName "changes.patch"
    $baseSha = [string]$manifest.base_head_sha
    $headMatches = ($baseSha -eq "" -or $currentHead.StartsWith($baseSha, [System.StringComparison]::OrdinalIgnoreCase) -or $baseSha.StartsWith($currentHead, [System.StringComparison]::OrdinalIgnoreCase))

    $wtRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("ga_mb_wt_" + $propId + "_" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
    $branchName = "feat/rsi-$propId"
    $branchCreated = $false
    $keepBranch = $false
    $appliedCleanly = $false

    try {
        if (-not $headMatches) {
            $chk3 = Invoke-GitQuiet @("-C", $RepoRoot, "apply", "--check", "--3way", $patchPath)
            if ($chk3.ExitCode -ne 0) {
                Write-DecisionAtomic -BundleDir $BundleDir.FullName -PropId $propId -RepoId $repoId -Status "superseded_drift" -Reason "HEAD drifted from $baseSha to $currentHead and 3-way check failed" -MergedSha ""
                Write-Output "[WATCH] DRIFT $propId (HEAD $baseSha -> $currentHead)"
                return
            }
        }

        $wtAdd = Invoke-GitQuiet @("-C", $RepoRoot, "worktree", "add", "-b", $branchName, $wtRoot, "HEAD")
        if ($wtAdd.ExitCode -ne 0) {
            throw ("git worktree add failed for branch " + $branchName + ": " + $wtAdd.Output)
        }
        $branchCreated = $true

        $ap = Invoke-GitQuiet @("-C", $wtRoot, "apply", $patchPath)
        if ($ap.ExitCode -ne 0) {
            Write-DecisionAtomic -BundleDir $BundleDir.FullName -PropId $propId -RepoId $repoId -Status "rejected" -Reason "git apply failed inside isolated worktree" -MergedSha ""
            Write-Output "[WATCH] REJECTED $propId (git apply failed)"
            return
        }
        $appliedCleanly = $true

        if (-not $SkipVerify) {
            $verifyCmd = (Read-Utf8Normalized (Join-Path $BundleDir.FullName "verify_cmd.txt")).Trim()
            if ($verifyCmd -ne "") {
                Push-Location $wtRoot
                try {
                    $global:LASTEXITCODE = 0
                    Invoke-Expression $verifyCmd | Out-Null
                    if ($LASTEXITCODE -ne 0) {
                        Write-DecisionAtomic -BundleDir $BundleDir.FullName -PropId $propId -RepoId $repoId -Status "rejected" -Reason "verify_cmd failed with exit code $LASTEXITCODE" -MergedSha ""
                        Write-Output "[WATCH] REJECTED $propId (verify exit $LASTEXITCODE)"
                        return
                    }
                } catch {
                    $errMsg = $_.Exception.Message
                    Write-DecisionAtomic -BundleDir $BundleDir.FullName -PropId $propId -RepoId $repoId -Status "rejected" -Reason ("verify_cmd threw error: " + $errMsg) -MergedSha ""
                    Write-Output "[WATCH] REJECTED $propId (verify exception: $errMsg)"
                    return
                } finally {
                    Pop-Location
                }
            }
        }

        if ($appliedCleanly -and $AutoCommitBranch) {
            [void](Invoke-GitQuiet @("-C", $wtRoot, "add", "-A"))
            $cm = Invoke-GitQuiet @("-C", $wtRoot, "commit", "-m", "feat(rsi): apply proposal $propId (Account B verified)")
            if ($cm.ExitCode -ne 0) {
                Write-DecisionAtomic -BundleDir $BundleDir.FullName -PropId $propId -RepoId $repoId -Status "rejected" -Reason "git commit failed under Account B identity" -MergedSha ""
                Write-Output "[WATCH] REJECTED $propId (commit failed)"
                return
            }
            $shaRes = Invoke-GitQuiet @("-C", $wtRoot, "rev-parse", "HEAD")
            $commitSha = $shaRes.Output
            $keepBranch = $true
            Write-DecisionAtomic -BundleDir $BundleDir.FullName -PropId $propId -RepoId $repoId -Status "merged" -Reason "Auto-verified and committed on branch $branchName (Account B, awaiting review/merge to main)" -MergedSha $commitSha
            Write-Output "[WATCH] MERGED_BRANCH $propId -> $branchName ($commitSha)"
        } else {
            Write-Output "[WATCH] VERIFIED_READY $propId (run apply_ga_proposal.ps1 to commit)"
        }
    } finally {
        Remove-TempWorktree -RepoRoot $RepoRoot -WorktreePath $wtRoot
        if ($branchCreated -and (-not $keepBranch)) {
            [void](Invoke-GitQuiet @("-C", $RepoRoot, "branch", "-D", $branchName))
        }
    }
}

function Invoke-ScanPass {
    param([string[]]$Roots)
    foreach ($root in $Roots) {
        if (-not (Test-Path $root)) {
            continue
        }
        $propDir = Join-Path $root ".ga-proposals"
        if (-not (Test-Path $propDir)) {
            continue
        }
        $dirs = Get-ChildItem -Path $propDir -Directory -ErrorAction SilentlyContinue | Sort-Object Name
        foreach ($d in $dirs) {
            $manPath = Join-Path $d.FullName "manifest.json"
            $decPath = Join-Path $d.FullName "decision.json"
            if ((Test-Path $manPath) -and (-not (Test-Path $decPath))) {
                Process-OneProposal -RepoRoot $root -BundleDir $d
            }
        }
    }
}

do {
    Invoke-ScanPass -Roots $RepoRoots
    if (-not $Once) {
        Start-Sleep -Seconds ([Math]::Max(5, $PollSeconds))
    }
} while (-not $Once)
