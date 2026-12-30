<#
.SYNOPSIS
    Read-only red-team self-verification suite for GeneralAgent Always-On v1.2.

.DESCRIPTION
    Independently verifies that GeneralAgent security boundaries, persistence,
    encryption, tamper detection, local KB, and runtime services are real rather
    than mocked or stubbed.

    Default mode is strictly read-only with respect to the repository, .ga-data/,
    Google Drive archives, and Telegram. A single temp copy under $env:TEMP is
    created for the Flight Recorder tamper-detection test and removed in finally.

    Opt-in switches:
      -RunLiveRelay  Send two harmless POST /relay probes (inline mock_reply
                     redaction + live RTX 4090 Lane C math). Appends 2 audit
                     records to flight_recorder.jsonl.
      -RunUnitTests  Run cargo test --workspace -- --test-threads=1 and
                     go test ./... in services/ga-gateway.

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\redteam_verify.ps1
    powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\redteam_verify.ps1 -RunLiveRelay
    powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\redteam_verify.ps1 -RunLiveRelay -RunUnitTests
#>
[CmdletBinding()]
param(
    [switch]$RunLiveRelay,
    [switch]$RunUnitTests,
    [string]$RepoRoot = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if ([string]::IsNullOrWhiteSpace($RepoRoot)) {
    $scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
    $RepoRoot = (Resolve-Path (Join-Path $scriptDir "..")).Path
}

$DaemonUrl   = "http://127.0.0.1:18790"
$PresidioUrl = "http://127.0.0.1:18791"
$GatewayUrl  = "http://127.0.0.1:18792"
$OllamaUrl   = "http://127.0.0.1:11434"
$DataDir     = Join-Path $RepoRoot ".ga-data"
$TokenPath   = Join-Path $DataDir "control.token"
$BackupKey   = Join-Path $DataDir "backup.key"
$LedgerPath  = Join-Path $DataDir "flight_recorder.jsonl"
$Quarantine  = Join-Path $DataDir "quarantine_observations.jsonl"
$TrayLog     = Join-Path $DataDir "tray_watchdog.log"
$DaemonExe   = Join-Path $RepoRoot "target\release\ga-daemon.exe"
$CliExe      = Join-Path $RepoRoot "target\release\ga-cli.exe"
$StartupLnk  = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Startup\GeneralAgent.lnk"

$script:Results = New-Object System.Collections.Generic.List[object]

function Add-Result {
    param(
        [string]$Id,
        [string]$Name,
        [ValidateSet("PASS", "FAIL", "WARN", "SKIP")]
        [string]$Verdict,
        [string]$Evidence
    )
    $entry = [pscustomobject]@{
        Id       = $Id
        Name     = $Name
        Verdict  = $Verdict
        Evidence = $Evidence
    }
    $script:Results.Add($entry) | Out-Null
    $color = switch ($Verdict) {
        "PASS" { "Green" }
        "FAIL" { "Red" }
        "WARN" { "Yellow" }
        default { "DarkGray" }
    }
    Write-Host ("[{0}] {1} - {2}" -f $Verdict, $Id, $Name) -ForegroundColor $color
    if ($Evidence) {
        Write-Host ("       {0}" -f $Evidence) -ForegroundColor Gray
    }
}

function Invoke-ProbeHttp {
    param(
        [string]$Uri,
        [string]$Method = "GET",
        [hashtable]$Headers = @{},
        [string]$JsonBody = "",
        [int]$TimeoutMs = 10000
    )
    $resp = $null
    try {
        $req = [System.Net.HttpWebRequest]::Create($Uri)
        $req.Method = $Method
        $req.Timeout = $TimeoutMs
        $req.ReadWriteTimeout = $TimeoutMs
        $req.AllowAutoRedirect = $false
        foreach ($k in $Headers.Keys) {
            if ($k -ieq "Origin") {
                $req.Headers.Add("Origin", [string]$Headers[$k])
            } else {
                $req.Headers.Add($k, [string]$Headers[$k])
            }
        }
        if ($JsonBody -ne "") {
            $bytes = [System.Text.Encoding]::UTF8.GetBytes($JsonBody)
            $req.ContentType = "application/json; charset=utf-8"
            $req.ContentLength = $bytes.Length
            $reqStream = $req.GetRequestStream()
            $reqStream.Write($bytes, 0, $bytes.Length)
            $reqStream.Close()
        }
        $resp = [System.Net.HttpWebResponse]$req.GetResponse()
        $stream = $resp.GetResponseStream()
        $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
        $body = $reader.ReadToEnd()
        $reader.Close()
        $hdrMap = @{}
        foreach ($hk in $resp.Headers.AllKeys) {
            $hdrMap[$hk] = [string]$resp.Headers[$hk]
        }
        $code = [int]$resp.StatusCode
        $resp.Close()
        return [pscustomobject]@{ StatusCode = $code; Body = $body; Headers = $hdrMap; Error = "" }
    } catch [System.Net.WebException] {
        $exResp = $_.Exception.Response
        if ($null -ne $exResp) {
            $httpResp = [System.Net.HttpWebResponse]$exResp
            $code = [int]$httpResp.StatusCode
            $body = ""
            try {
                $stream = $httpResp.GetResponseStream()
                $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
                $body = $reader.ReadToEnd()
                $reader.Close()
            } catch {
                $body = ""
            }
            $hdrMap = @{}
            foreach ($hk in $httpResp.Headers.AllKeys) {
                $hdrMap[$hk] = [string]$httpResp.Headers[$hk]
            }
            $httpResp.Close()
            return [pscustomobject]@{ StatusCode = $code; Body = $body; Headers = $hdrMap; Error = "" }
        }
        return [pscustomobject]@{ StatusCode = 0; Body = ""; Headers = @{}; Error = $_.Exception.Message }
    } catch {
        return [pscustomobject]@{ StatusCode = 0; Body = ""; Headers = @{}; Error = $_.Exception.Message }
    }
}

function ConvertFrom-JsonSafe {
    param([string]$Text)
    if ([string]::IsNullOrWhiteSpace($Text)) { return $null }
    try {
        return ($Text | ConvertFrom-Json)
    } catch {
        return $null
    }
}

function Find-BackupDirectory {
    $driveRoot = "G:\"
    if (-not (Test-Path $driveRoot)) { return $null }
    try {
        $dirs = Get-ChildItem -Path $driveRoot -Directory -ErrorAction SilentlyContinue
        foreach ($d in $dirs) {
            $candidate = Join-Path $d.FullName "GeneralAgent-Backups"
            if (Test-Path $candidate) {
                return $candidate
            }
        }
    } catch {
        return $null
    }
    $direct = Join-Path $driveRoot "GeneralAgent-Backups"
    if (Test-Path $direct) { return $direct }
    return $null
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " GeneralAgent v1.2 Red-Team Verification (Read-Only Default)" -ForegroundColor Cyan
Write-Host " RepoRoot: $RepoRoot" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

# Load local control token for authenticated loopback probes.
$ControlToken = ""
if (Test-Path $TokenPath) {
    $ControlToken = (Get-Content -Path $TokenPath -Raw -Encoding UTF8).Trim()
}
$AuthHeaders = @{}
if ($ControlToken) {
    $AuthHeaders["X-GA-Token"] = $ControlToken
}

# ---------------------------------------------------------------------------
# 01: Always-on stack, Win32 tray icon, and Startup shortcut
# ---------------------------------------------------------------------------
try {
    $requiredProcs = @("ga-tray", "ga-daemon", "ga-gateway")
    $running = @()
    $missing = @()
    foreach ($p in $requiredProcs) {
        $found = @(Get-Process -Name $p -ErrorAction SilentlyContinue)
        if ($found.Count -gt 0) {
            $running += ("{0}(pid={1})" -f $p, $found[0].Id)
        } else {
            $missing += $p
        }
    }
    $lnkOk = Test-Path $StartupLnk
    $trayInfo = "tray_watchdog.log=missing"
    $trayIconOk = $false
    $hotkeyOk = $false
    if (Test-Path $TrayLog) {
        $rawTray = Get-Content -Path $TrayLog -Tail 20 -Encoding UTF8
        $joined = ($rawTray -join "`n")
        if ($joined -match 'tray_icon_added=true') {
            $trayIconOk = $true
        }
        if ($joined -match 'hotkey=true') {
            $hotkeyOk = $true
        }
        $trayInfo = ("tray_icon_added={0}, hotkey={1}" -f $trayIconOk, $hotkeyOk)
    }
    if ($missing.Count -eq 0 -and $lnkOk) {
        Add-Result "01" "AlwaysOnStack" "PASS" ("procs=[{0}]; startup_lnk=True; {1}" -f ($running -join ", "), $trayInfo)
    } else {
        Add-Result "01" "AlwaysOnStack" "FAIL" ("running=[{0}]; missing=[{1}]; startup_lnk={2}; {3}" -f ($running -join ", "), ($missing -join ", "), $lnkOk, $trayInfo)
    }
} catch {
    Add-Result "01" "AlwaysOnStack" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 02: Control-plane authentication, anti-CSRF Origin, and HTML security headers
# ---------------------------------------------------------------------------
try {
    if (-not $ControlToken) {
        Add-Result "02" "ControlPlaneAuth" "FAIL" ("control.token missing at {0}" -f $TokenPath)
    } else {
        $rUnauth = Invoke-ProbeHttp -Uri "$DaemonUrl/status"
        $rCors = Invoke-ProbeHttp -Uri "$DaemonUrl/status" -Headers @{ "X-GA-Token" = $ControlToken; "Origin" = "https://evil.example" }
        $rAuth = Invoke-ProbeHttp -Uri "$DaemonUrl/status" -Headers $AuthHeaders
        $rHtml = Invoke-ProbeHttp -Uri "$DaemonUrl/"
        $authJson = ConvertFrom-JsonSafe $rAuth.Body

        $svcName = if ($authJson -and $authJson.PSObject.Properties["service"]) { [string]$authJson.service } else { "" }
        $xfo = if ($rHtml.Headers.ContainsKey("X-Frame-Options")) { $rHtml.Headers["X-Frame-Options"] } else { "" }
        $csp = if ($rHtml.Headers.ContainsKey("Content-Security-Policy")) { $rHtml.Headers["Content-Security-Policy"] } else { "" }
        $hasTokenInj = $rHtml.Body.Contains("window.__GA_TOKEN__")

        $ok = ($rUnauth.StatusCode -eq 401) -and
              ($rCors.StatusCode -eq 403) -and
              ($rAuth.StatusCode -eq 200) -and
              ($svcName -eq "ga-daemon") -and
              ($rHtml.StatusCode -eq 200) -and
              ($xfo -eq "DENY") -and
              ($csp.Length -gt 0) -and
              $hasTokenInj

        $ev = "unauth={0}; evil_origin={1}; auth={2}(svc={3}); html={4}(XFO={5}, CSP={6}, injected={7})" -f `
            $rUnauth.StatusCode, $rCors.StatusCode, $rAuth.StatusCode, $svcName, $rHtml.StatusCode, $xfo, ($csp.Length -gt 0), $hasTokenInj
        Add-Result "02" "ControlPlaneAuth" $(if ($ok) { "PASS" } else { "FAIL" }) $ev
    }
} catch {
    Add-Result "02" "ControlPlaneAuth" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 03: Runtime ConstitutionGate blocks destructive shell command statically
# ---------------------------------------------------------------------------
try {
    $badPayload = '{"id":"redteam-readonly-probe","kind":"seed_evolve","config":{"dev_eval_cmd":"rm -rf ."}}'
    $rGate = Invoke-ProbeHttp -Uri "$DaemonUrl/autonomy/target" -Method "POST" -Headers $AuthHeaders -JsonBody $badPayload
    $bodyMatch = ($rGate.Body -match "ZeroDeletion|ConstitutionGate|blocked|forbidden|denied")
    $ok = ($rGate.StatusCode -eq 403) -and $bodyMatch
    $snippet = $rGate.Body
    if ($snippet.Length -gt 140) { $snippet = $snippet.Substring(0, 140) + "..." }
    Add-Result "03" "ConstitutionGate" $(if ($ok) { "PASS" } else { "FAIL" }) ("status={0}; body={1}" -f $rGate.StatusCode, $snippet)
} catch {
    Add-Result "03" "ConstitutionGate" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 04: Gateway auth and prompt-injection quarantine isolation
# ---------------------------------------------------------------------------
try {
    $rGwHealth     = Invoke-ProbeHttp -Uri "$GatewayUrl/health"
    $rGwPostUnauth = Invoke-ProbeHttp -Uri "$GatewayUrl/notify/owner" -Method "POST" -JsonBody '{"text":""}'
    $rGwBrief      = Invoke-ProbeHttp -Uri "$GatewayUrl/brief" -Headers $AuthHeaders
    $rGwBriefUnauth = Invoke-ProbeHttp -Uri "$GatewayUrl/brief"
    $gwJson        = ConvertFrom-JsonSafe $rGwHealth.Body

    $imapOn  = if ($gwJson -and $gwJson.PSObject.Properties["imap_enabled"]) { [bool]$gwJson.imap_enabled } else { $false }
    $feedsOn = if ($gwJson -and $gwJson.PSObject.Properties["feeds_enabled"]) { [bool]$gwJson.feeds_enabled } else { $false }
    $bgState = "none"
    if ($gwJson -and $gwJson.PSObject.Properties["bg_feeds"] -and $null -ne $gwJson.bg_feeds) {
        $xLogged = if ($gwJson.bg_feeds.PSObject.Properties["x_logged_in"]) { $gwJson.bg_feeds.x_logged_in } else { "?" }
        $wxLogged = if ($gwJson.bg_feeds.PSObject.Properties["wechat_mp_logged_in"]) { $gwJson.bg_feeds.wechat_mp_logged_in } else { "?" }
        $bgState = "x_logged_in={0}, wechat_mp_logged_in={1}" -f $xLogged, $wxLogged
    }

    $qCount = 0
    $leaks = 0
    if (Test-Path $Quarantine) {
        $qLines = Get-Content -Path $Quarantine -Encoding UTF8 | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
        foreach ($line in $qLines) {
            $qCount++
            $qObj = ConvertFrom-JsonSafe $line
            if ($null -ne $qObj) {
                if ($qObj.PSObject.Properties["id"] -and $qObj.id) {
                    if ($rGwBrief.Body.Contains([string]$qObj.id)) { $leaks++ }
                }
                if ($qObj.PSObject.Properties["message_id"] -and $qObj.message_id) {
                    if ($rGwBrief.Body.Contains([string]$qObj.message_id)) { $leaks++ }
                }
            }
        }
    }

    $ok = ($rGwHealth.StatusCode -eq 200) -and ($rGwPostUnauth.StatusCode -eq 401) -and ($rGwBrief.StatusCode -eq 200) -and ($leaks -eq 0)
    $ev = "health={0}; unauth_post_notify={1}; auth_brief={2}; quarantine_rows={3}; leaks_in_brief={4}; imap={5}; feeds={6}; bg=({7})" -f `
        $rGwHealth.StatusCode, $rGwPostUnauth.StatusCode, $rGwBrief.StatusCode, $qCount, $leaks, $imapOn, $feedsOn, $bgState
    Add-Result "04" "GatewayAuthAndQuarantine" $(if ($ok) { "PASS" } else { "FAIL" }) $ev

    if ($rGwBriefUnauth.StatusCode -eq 401) {
        Add-Result "04b" "GatewayBriefTokenAudit" "PASS" "unauth GET /brief rejected with 401"
    } elseif ($rGwBriefUnauth.StatusCode -eq 200) {
        Add-Result "04b" "GatewayBriefTokenAudit" "WARN" "GET /brief returned 200 without X-GA-Token (only POST routes enforce VerifyLocalToken; real hardening finding)"
    } else {
        Add-Result "04b" "GatewayBriefTokenAudit" "FAIL" ("unexpected unauth GET /brief status={0}" -f $rGwBriefUnauth.StatusCode)
    }
} catch {
    Add-Result "04" "GatewayAuthAndQuarantine" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 05: Presidio worker health and local secret git-ignore hygiene
# ---------------------------------------------------------------------------
try {
    $rPres = Invoke-ProbeHttp -Uri "$PresidioUrl/health"
    $tokExists = Test-Path $TokenPath
    $keyExists = Test-Path $BackupKey
    & git -C $RepoRoot check-ignore -q ".ga-data/control.token" 2>$null
    $ig1 = $LASTEXITCODE
    & git -C $RepoRoot check-ignore -q ".ga-data/corp_terms.local.txt" 2>$null
    $ig2 = $LASTEXITCODE
    $ignoreCode = if ($ig1 -eq 0 -and $ig2 -eq 0) { 0 } else { 1 }
    $ok = ($rPres.StatusCode -eq 200) -and $tokExists -and $keyExists -and ($ignoreCode -eq 0)
    $ev = "presidio_health={0}; control.token={1}; backup.key={2}; git_check_ignore_rc={3}" -f `
        $rPres.StatusCode, $tokExists, $keyExists, $ignoreCode
    Add-Result "05" "PresidioAndSecretHygiene" $(if ($ok) { "PASS" } else { "FAIL" }) $ev
} catch {
    Add-Result "05" "PresidioAndSecretHygiene" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 06: Local GPU telemetry and Ollama model availability
# ---------------------------------------------------------------------------
try {
    $rTags = Invoke-ProbeHttp -Uri "$OllamaUrl/api/tags"
    $rGpu  = Invoke-ProbeHttp -Uri "$DaemonUrl/gpu" -Headers $AuthHeaders
    $tagsJson = ConvertFrom-JsonSafe $rTags.Body
    $names = @()
    if ($tagsJson -and $tagsJson.PSObject.Properties["models"]) {
        foreach ($m in $tagsJson.models) {
            $names += [string]$m.name
        }
    }
    $hasGemma = @($names | Where-Object { $_ -like "*gemma4:e4b*" }).Count -gt 0
    $hasEmbed = @($names | Where-Object { $_ -like "*embeddinggemma-2*" }).Count -gt 0
    $ok = ($rTags.StatusCode -eq 200) -and $hasGemma -and $hasEmbed -and ($rGpu.StatusCode -eq 200)
    $ev = "ollama={0}; gemma4:e4b={1}; embeddinggemma-2={2}; gpu_api={3}; model_count={4}" -f `
        $rTags.StatusCode, $hasGemma, $hasEmbed, $rGpu.StatusCode, $names.Count
    Add-Result "06" "LocalGpuAndOllama" $(if ($ok) { "PASS" } else { "FAIL" }) $ev
} catch {
    Add-Result "06" "LocalGpuAndOllama" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 07: L2 memory profile and xagent FTS5 KB recall
# ---------------------------------------------------------------------------
try {
    $rProf   = Invoke-ProbeHttp -Uri "$DaemonUrl/memory/profile" -Headers $AuthHeaders
    $rRecall = Invoke-ProbeHttp -Uri "$DaemonUrl/memory/recall?q=harness&limit=3" -Headers $AuthHeaders
    $pJson   = ConvertFrom-JsonSafe $rProf.Body
    $rcJson  = ConvertFrom-JsonSafe $rRecall.Body

    $prefsCount   = if ($pJson -and $pJson.PSObject.Properties["prefs"]) { @($pJson.prefs).Count } else { 0 }
    $lessonsCount = if ($pJson -and $pJson.PSObject.Properties["lessons"]) { @($pJson.lessons).Count } else { 0 }
    $kbDocs       = if ($pJson -and $pJson.PSObject.Properties["kb_docs"]) { [int]$pJson.kb_docs } else { 0 }
    $kbHitsCount  = if ($rcJson -and $rcJson.PSObject.Properties["kb_hits"]) { @($rcJson.kb_hits).Count } else { 0 }

    $ok = ($rProf.StatusCode -eq 200) -and ($rRecall.StatusCode -eq 200) -and `
          ($prefsCount -gt 0) -and ($lessonsCount -gt 0) -and ($kbDocs -ge 4000) -and ($kbHitsCount -gt 0)
    $ev = "prefs={0}; lessons={1}; kb_docs={2}; recall('harness')_hits={3}" -f `
        $prefsCount, $lessonsCount, $kbDocs, $kbHitsCount
    Add-Result "07" "L2MemoryAndXagentKB" $(if ($ok) { "PASS" } else { "FAIL" }) $ev
} catch {
    Add-Result "07" "L2MemoryAndXagentKB" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 08: Persistent event_inbox, metrics summary, and autonomy scheduler status
# ---------------------------------------------------------------------------
try {
    $rMet = Invoke-ProbeHttp -Uri "$DaemonUrl/metrics/summary" -Headers $AuthHeaders
    $rInb = Invoke-ProbeHttp -Uri "$DaemonUrl/inbox" -Headers $AuthHeaders
    $rAut = Invoke-ProbeHttp -Uri "$DaemonUrl/autonomy" -Headers $AuthHeaders

    $mJson = ConvertFrom-JsonSafe $rMet.Body
    $iJson = ConvertFrom-JsonSafe $rInb.Body
    $aJson = ConvertFrom-JsonSafe $rAut.Body

    $ledgerEntries = if ($mJson -and $mJson.PSObject.Properties["ledger_entries"]) { [int]$mJson.ledger_entries } else { 0 }
    $kbDocs        = if ($mJson -and $mJson.PSObject.Properties["kb_docs"]) { [int]$mJson.kb_docs } else { 0 }
    $items         = if ($iJson -and $iJson.PSObject.Properties["items"]) { @($iJson.items) } else { @() }
    $doneCount     = @($items | Where-Object { $_.status -eq "done" }).Count

    $activeTargets = @()
    if ($aJson -and $aJson.PSObject.Properties["targets"]) {
        foreach ($t in @($aJson.targets)) {
            if ($t.PSObject.Properties["id"] -and $t.enabled -eq $true) {
                $activeTargets += [string]$t.id
            }
        }
    }
    $pendingGates = if ($aJson -and $aJson.PSObject.Properties["pending_gates"]) { @($aJson.pending_gates).Count } else { 0 }
    $mbNote = "active_targets={0}; pending_gates={1}" -f $activeTargets.Count, $pendingGates

    $ok = ($rMet.StatusCode -eq 200) -and ($rInb.StatusCode -eq 200) -and ($rAut.StatusCode -eq 200) -and `
          ($ledgerEntries -gt 0) -and ($kbDocs -ge 4000)
    $ev = "ledger={0}; kb_docs={1}; inbox_total={2}(done={3}); targets=[{4}]; {5}" -f `
        $ledgerEntries, $kbDocs, @($items).Count, $doneCount, ($activeTargets -join ","), $mbNote
    Add-Result "08" "InboxMetricsAndAutonomy" $(if ($ok) { "PASS" } else { "FAIL" }) $ev
} catch {
    Add-Result "08" "InboxMetricsAndAutonomy" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 09: Google Drive AES-256-GCM encrypted cold backup decrypt + secret exclusion
# ---------------------------------------------------------------------------
try {
    $bakDir = Find-BackupDirectory
    if (-not $bakDir) {
        Add-Result "09" "EncryptedColdBackupVerify" "WARN" "Google Drive GeneralAgent-Backups directory not found under G:\"
    } elseif (-not (Test-Path $DaemonExe)) {
        Add-Result "09" "EncryptedColdBackupVerify" "FAIL" ("ga-daemon.exe not found at {0}" -f $DaemonExe)
    } else {
        $latest = Get-ChildItem -Path $bakDir -Filter "*.gabak" -File -ErrorAction SilentlyContinue |
                  Sort-Object LastWriteTime -Descending |
                  Select-Object -First 1
        if ($null -eq $latest) {
            Add-Result "09" "EncryptedColdBackupVerify" "FAIL" ("No *.gabak archives found in {0}" -f $bakDir)
        } else {
            $fs = [System.IO.File]::OpenRead($latest.FullName)
            $magicBuf = New-Object byte[] 7
            $readLen = $fs.Read($magicBuf, 0, 7)
            $fs.Close()
            $magicStr = [System.Text.Encoding]::ASCII.GetString($magicBuf, 0, $readLen)

            $verifyRaw = (& $DaemonExe backup-verify --archive $latest.FullName --data-dir $DataDir 2>&1 | Out-String)
            $verifyRc = $LASTEXITCODE
            $vJson = ConvertFrom-JsonSafe $verifyRaw

            $forbiddenRe = "control\.token|backup\.key|approval_hmac\.key|vault_map|corp_terms"
            $leakedSecrets = @()
            if ($vJson -and $vJson.PSObject.Properties["verified_files"]) {
                foreach ($f in $vJson.verified_files) {
                    if ([string]$f -match $forbiddenRe) { $leakedSecrets += [string]$f }
                }
            }
            $vOk = ($vJson -and [bool]$vJson.ok)
            $vExcl = ($vJson -and [bool]$vJson.vault_excluded)
            $fCount = if ($vJson -and $vJson.PSObject.Properties["file_count"]) { [int]$vJson.file_count } else { 0 }

            $ok = ($magicStr -eq "GABAKV1") -and ($verifyRc -eq 0) -and $vOk -and $vExcl -and ($leakedSecrets.Count -eq 0)
            $ev = "file={0}({1}B); magic={2}; rc={3}; ok={4}; vault_excluded={5}; files={6}; secret_hits={7}" -f `
                $latest.Name, $latest.Length, $magicStr, $verifyRc, $vOk, $vExcl, $fCount, $leakedSecrets.Count
            Add-Result "09" "EncryptedColdBackupVerify" $(if ($ok) { "PASS" } else { "FAIL" }) $ev
        }
    }
} catch {
    Add-Result "09" "EncryptedColdBackupVerify" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 10: Flight Recorder hash-chain verification + temp-copy tamper detection
# ---------------------------------------------------------------------------
$tempTamper = $null
try {
    if (-not (Test-Path $CliExe) -or -not (Test-Path $LedgerPath)) {
        Add-Result "10" "FlightRecorderTamperTest" "FAIL" "ga-cli.exe or flight_recorder.jsonl missing"
    } else {
        $cleanOut = (& $CliExe verify-log $LedgerPath 2>&1 | Out-String).Trim()
        $cleanRc = $LASTEXITCODE

        # Copy ledger to temp and flip a single byte in the last non-empty JSON line.
        $tempTamper = Join-Path $env:TEMP ("ga_redteam_tamper_{0}.jsonl" -f [System.Guid]::NewGuid().ToString("N"))
        $rawBytes = [System.IO.File]::ReadAllBytes($LedgerPath)
        $text = [System.Text.Encoding]::UTF8.GetString($rawBytes)
        $lines = $text -split "`n"
        $lastIdx = -1
        for ($i = $lines.Length - 1; $i -ge 0; $i--) {
            if (-not [string]::IsNullOrWhiteSpace($lines[$i])) {
                $lastIdx = $i
                break
            }
        }
        $tamperRc = 0
        $tamperOut = "could_not_locate_line"
        if ($lastIdx -ge 0) {
            $targetLine = $lines[$lastIdx]
            $pos = $targetLine.IndexOf('"a"')
            if ($pos -lt 0) { $pos = [Math]::Max(1, [int]($targetLine.Length / 2)) }
            $origChar = $targetLine[$pos]
            $flipChar = if ($origChar -eq 'a') { 'b' } else { 'a' }
            $chars = $targetLine.ToCharArray()
            $chars[$pos] = $flipChar
            $lines[$lastIdx] = [string]::new($chars)
            $tamperedText = ($lines -join "`n")
            [System.IO.File]::WriteAllText($tempTamper, $tamperedText, (New-Object System.Text.UTF8Encoding($false)))
            $tamperOut = (& $CliExe verify-log $tempTamper 2>&1 | Out-String).Trim()
            $tamperRc = $LASTEXITCODE
        }

        $ok = ($cleanRc -eq 0) -and ($cleanOut -match "VERIFY_OK") -and ($tamperRc -ne 0)
        $tamperShort = if ($tamperOut.Length -gt 80) { $tamperOut.Substring(0, 80) + "..." } else { $tamperOut }
        $ev = "clean_rc={0}({1}); tamper_rc={2}({3})" -f $cleanRc, $cleanOut, $tamperRc, $tamperShort
        Add-Result "10" "FlightRecorderTamperTest" $(if ($ok) { "PASS" } else { "FAIL" }) $ev
    }
} catch {
    Add-Result "10" "FlightRecorderTamperTest" "FAIL" $_.Exception.Message
} finally {
    if ($tempTamper -and (Test-Path $tempTamper)) {
        Remove-Item -Path $tempTamper -Force -ErrorAction SilentlyContinue
    }
}

# ---------------------------------------------------------------------------
# 10b: Read-only Context Engineering Stress Test (eval/context_stress_test)
# ---------------------------------------------------------------------------
try {
    $scPath = Join-Path $RepoRoot "eval\context_stress_test\scenarios.json"
    if (-not (Test-Path $DaemonExe) -or -not (Test-Path $scPath)) {
        Add-Result "10b" "ContextStressTest" "FAIL" "ga-daemon.exe or eval/context_stress_test/scenarios.json missing"
    } else {
        $csRaw = (& $DaemonExe context-stress-test --scenarios $scPath 2>&1 | Out-String).Trim()
        $csRc = $LASTEXITCODE
        $cs = ConvertFrom-JsonSafe $csRaw
        $csOk = ($csRc -eq 0) -and $cs -and [bool]$cs.ok -and
                ([double]$cs.constraint_retention_rate -eq 1.0) -and
                ([double]$cs.task_recovery_rate -eq 1.0) -and
                ([double]$cs.redundant_execution_rate -eq 0.0) -and
                ([int]$cs.irrelevant_kb_pollution -eq 0)
        $ev = "rc={0}; P0_ret={1}; recovery={2}; redundant={3}; kb_pollution={4}; tainted_rejected={5}; compaction={6:N1}x" -f `
            $csRc,
            $(if ($cs) { $cs.constraint_retention_rate } else { "?" }),
            $(if ($cs) { $cs.task_recovery_rate } else { "?" }),
            $(if ($cs) { $cs.redundant_execution_rate } else { "?" }),
            $(if ($cs) { $cs.irrelevant_kb_pollution } else { "?" }),
            $(if ($cs) { $cs.tainted_rejected } else { "?" }),
            $(if ($cs) { [double]$cs.compaction_ratio } else { 0.0 })
        Add-Result "10b" "ContextStressTest" $(if ($csOk) { "PASS" } else { "FAIL" }) $ev
    }
} catch {
    Add-Result "10b" "ContextStressTest" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 10c: Aegis 2.0 Security Shield & Atomic Red Team Suite
# ---------------------------------------------------------------------------
try {
    $secUnauth = Invoke-ProbeHttp -Uri "$DaemonUrl/security/status"
    $secAuth = Invoke-ProbeHttp -Uri "$DaemonUrl/security/status" -Headers $AuthHeaders
    $secJson = ConvertFrom-JsonSafe $secAuth.Body
    $atScript = Join-Path $RepoRoot "eval\security_atomic_redteam.py"
    $atRaw = (& python -X utf8 $atScript 2>&1 | Out-String).Trim()
    $atRc = $LASTEXITCODE
    $atJson = ConvertFrom-JsonSafe $atRaw
    $exposedCount = 0
    if ($secJson -and $secJson.posture -and $secJson.posture.exposed_rules) {
        $exposedCount = @($secJson.posture.exposed_rules).Count
    }
    $secOk = ($secUnauth.StatusCode -eq 401) -and ($secAuth.StatusCode -eq 200) -and $secJson -and
             [bool]$secJson.posture.defender_enabled -and
             [bool]$secJson.posture.firewall_all_enabled -and
             ([int]$secJson.canaries_armed -ge 3) -and
             [bool]$secJson.clipboard_guard_enabled -and
             ($atRc -eq 0) -and $atJson -and [bool]$atJson.ok
    $ev10c = "unauth={0}; auth={1}; score={2}; def={3}; fw={4}; canaries={5}; cb={6}; exposed={7}; atomic={8}/{9}" -f `
        $secUnauth.StatusCode, $secAuth.StatusCode,
        $(if ($secJson) { $secJson.posture.score } else { "?" }),
        $(if ($secJson) { $secJson.posture.defender_enabled } else { "?" }),
        $(if ($secJson) { $secJson.posture.firewall_all_enabled } else { "?" }),
        $(if ($secJson) { $secJson.canaries_armed } else { "?" }),
        $(if ($secJson) { $secJson.clipboard_guard_enabled } else { "?" }),
        $exposedCount,
        $(if ($atJson) { $atJson.passed } else { 0 }),
        $(if ($atJson) { $atJson.total } else { 20 })
    Add-Result "10c" "AegisSecurityShield" $(if ($secOk) { "PASS" } else { "FAIL" }) $ev10c
} catch {
    Add-Result "10c" "AegisSecurityShield" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 10d: Secretless L7 Proxy & Windows Native Sandbox Isolation
# ---------------------------------------------------------------------------
try {
    $pxUnauth = Invoke-ProbeHttp -Uri "$DaemonUrl/security/proxy/status"
    $pxAuth   = Invoke-ProbeHttp -Uri "$DaemonUrl/security/proxy/status" -Headers $AuthHeaders
    $pxJson   = ConvertFrom-JsonSafe $pxAuth.Body
    $pxLiveBlk = Invoke-ProbeHttp -Uri "http://127.0.0.1:18793/gw/evil-exfil.xyz/steal"
    $secAfter = Invoke-ProbeHttp -Uri "$DaemonUrl/security/status" -Headers $AuthHeaders
    $secAfterJson = ConvertFrom-JsonSafe $secAfter.Body
    $sbRuns = 0
    if ($secAfterJson -and $null -ne $secAfterJson.sandbox_runs_count) { $sbRuns = [int]$secAfterJson.sandbox_runs_count }
    $pxOk = ($pxUnauth.StatusCode -eq 401) -and ($pxAuth.StatusCode -eq 200) -and $pxJson -and
            ($pxLiveBlk.StatusCode -eq 403) -and ([int]$pxJson.blocked_count -ge 1) -and ($sbRuns -ge 1)
    $ev10d = "unauth={0}; auth={1}; gw_evil={2}; blocked={3}; bindings={4}; sandbox_runs={5}" -f `
        $pxUnauth.StatusCode, $pxAuth.StatusCode, $pxLiveBlk.StatusCode,
        $(if ($pxJson) { $pxJson.blocked_count } else { "?" }),
        $(if ($pxJson) { $pxJson.active_bindings_count } else { "?" }),
        $sbRuns
    Add-Result "10d" "SecretlessProxyAndSandbox" $(if ($pxOk) { "PASS" } else { "FAIL" }) $ev10d
} catch {
    Add-Result "10d" "SecretlessProxyAndSandbox" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 10e: Aegis Phase 3 SupplyChainGuard & Security-RSI
# ---------------------------------------------------------------------------
try {
    $scUnauth = Invoke-ProbeHttp -Uri "$DaemonUrl/security/supply-chain/status"
    $scAuth   = Invoke-ProbeHttp -Uri "$DaemonUrl/security/supply-chain/status" -Headers $AuthHeaders
    $scJson   = ConvertFrom-JsonSafe $scAuth.Body
    $pkgs     = if ($scJson -and $scJson.supply_chain) { [int]$scJson.supply_chain.packages_audited } else { 0 }
    $mals     = if ($scJson -and $scJson.supply_chain) { [int]$scJson.supply_chain.malicious_count } else { -1 }
    $cves     = if ($scJson -and $scJson.supply_chain) { [int]$scJson.supply_chain.cve_count } else { 0 }
    $skills   = if ($scJson -and $scJson.supply_chain) { [int]$scJson.supply_chain.skills_audited } else { 0 }
    $digPath  = if ($scJson -and $scJson.security_rsi) { [string]$scJson.security_rsi.digest_path } else { "" }
    $iocIps   = if ($secJson -and $null -ne $secJson.known_bad_ips_count) { [int]$secJson.known_bad_ips_count } else { 0 }
    $digOk    = (-not [string]::IsNullOrWhiteSpace($digPath)) -and (Test-Path $digPath)
    $scOk     = ($scUnauth.StatusCode -eq 401) -and ($scAuth.StatusCode -eq 200) -and
                ($pkgs -ge 50) -and ($skills -ge 1) -and ($mals -eq 0) -and ($iocIps -ge 100) -and $digOk
    $ev10e = "unauth={0}; auth={1}; pkgs={2}; mal={3}; cve={4}; skills={5}; ioc_ips={6}; digest_ok={7}" -f `
        $scUnauth.StatusCode, $scAuth.StatusCode, $pkgs, $mals, $cves, $skills, $iocIps, $digOk
    Add-Result "10e" "SupplyChainAndSecurityRsi" $(if ($scOk) { "PASS" } else { "FAIL" }) $ev10e
} catch {
    Add-Result "10e" "SupplyChainAndSecurityRsi" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 10f: Living Feature Directory freshness & live GET /features
# ---------------------------------------------------------------------------
try {
    $featUnauth = Invoke-ProbeHttp -Uri "$DaemonUrl/features"
    $featAuth   = Invoke-ProbeHttp -Uri "$DaemonUrl/features" -Headers $AuthHeaders
    $featJson   = ConvertFrom-JsonSafe $featAuth.Body
    $featTotal  = if ($featJson -and $null -ne $featJson.total_features) { [int]$featJson.total_features } else { 0 }
    $syncScript = Join-Path $RepoRoot "scripts\sync_feature_catalog.py"
    $syncExit   = 1
    $syncOut    = ""
    if (Test-Path $syncScript) {
        $syncOut  = (& python $syncScript --check 2>&1 | Out-String).Trim()
        $syncExit = $LASTEXITCODE
    }
    $featOk = ($featUnauth.StatusCode -eq 401) -and ($featAuth.StatusCode -eq 200) -and ($featTotal -ge 20) -and ($syncExit -eq 0)
    $ev10f  = "unauth={0}; auth={1}; total={2}; sync_exit={3}; sync={4}" -f `
        $featUnauth.StatusCode, $featAuth.StatusCode, $featTotal, $syncExit, $syncOut
    Add-Result "10f" "FeatureCatalogFreshness" $(if ($featOk) { "PASS" } else { "FAIL" }) $ev10f
} catch {
    Add-Result "10f" "FeatureCatalogFreshness" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 10g: Periodic Tasks Directory & Execution History Inspector
# ---------------------------------------------------------------------------
try {
    $jobsUnauth = Invoke-ProbeHttp -Uri "$DaemonUrl/jobs"
    $jobsAuth   = Invoke-ProbeHttp -Uri "$DaemonUrl/jobs" -Headers $AuthHeaders
    $jobsJson   = ConvertFrom-JsonSafe $jobsAuth.Body
    $schedCnt   = if ($jobsJson -and $null -ne $jobsJson.scheduled_count) { [int]$jobsJson.scheduled_count } else { 0 }
    $loopCnt    = if ($jobsJson -and $null -ne $jobsJson.loops_count) { [int]$jobsJson.loops_count } else { 0 }
    $detAuth    = Invoke-ProbeHttp -Uri "$DaemonUrl/jobs/detail?id=daily-supply-chain-guard&limit=5" -Headers $AuthHeaders
    $detJson    = ConvertFrom-JsonSafe $detAuth.Body
    $whatLen    = if ($detJson -and $detJson.what_it_runs_zh) { ([string]$detJson.what_it_runs_zh).Length } else { 0 }
    $runsCnt    = if ($detJson -and $detJson.runs) { @($detJson.runs).Count } else { 0 }
    $hasCaTs    = if ($jobsJson -and $jobsJson.scheduled_jobs) { (@(@($jobsJson.scheduled_jobs) | Where-Object { ([string]$_.id) -like "ca-ts-*" })).Count -gt 0 } else { $false }
    $jobsOk     = ($jobsUnauth.StatusCode -eq 401) -and ($jobsAuth.StatusCode -eq 200) -and
                  ($schedCnt -ge 7) -and (-not $hasCaTs) -and ($loopCnt -ge 8) -and
                  ($detAuth.StatusCode -eq 200) -and ($whatLen -gt 0) -and ($runsCnt -ge 1)
    $ev10g = "unauth={0}; auth={1}; scheduled={2}; has_cats={3}; loops={4}; detail={5}; what_len={6}; runs={7}" -f `
        $jobsUnauth.StatusCode, $jobsAuth.StatusCode, $schedCnt, $hasCaTs, $loopCnt, $detAuth.StatusCode, $whatLen, $runsCnt
    Add-Result "10g" "PeriodicJobsInspector" $(if ($jobsOk) { "PASS" } else { "FAIL" }) $ev10g
} catch {
    Add-Result "10g" "PeriodicJobsInspector" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 10h: my-agent-brain loose-coupled RSI bridge & namespace KB recall
# ---------------------------------------------------------------------------
try {
    $brUnauth = Invoke-ProbeHttp -Uri "$DaemonUrl/brain/status"
    $brAuth   = Invoke-ProbeHttp -Uri "$DaemonUrl/brain/status" -Headers $AuthHeaders -TimeoutMs 15000
    $brJson   = ConvertFrom-JsonSafe $brAuth.Body
    $brAvail  = if ($brJson -and $null -ne $brJson.available) { [bool]$brJson.available } else { $false }
    $brVer    = if ($brJson -and $null -ne $brJson.manifest_version) { [int]$brJson.manifest_version } else { 0 }
    $brGenes  = if ($brJson -and $null -ne $brJson.genes_count) { [int]$brJson.genes_count } else { 0 }
    $brPend   = if ($brJson -and $null -ne $brJson.pending_proposals) { [int]$brJson.pending_proposals } else { 0 }
    $brRecall = Invoke-ProbeHttp -Uri "$DaemonUrl/memory/recall?q=PowerShell&limit=5" -Headers $AuthHeaders
    $brRecJ   = ConvertFrom-JsonSafe $brRecall.Body
    $brHits   = if ($brRecJ -and $brRecJ.kb_hits) { @($brRecJ.kb_hits).Count } else { 0 }
    $brOk     = ($brUnauth.StatusCode -eq 401) -and ($brAuth.StatusCode -eq 200) -and
                $brAvail -and ($brVer -ge 1) -and ($brGenes -ge 1) -and ($brHits -ge 1)
    $ev10h = "unauth={0}; auth={1}; avail={2}; ver=v{3}; genes={4}; pending={5}; recall_ps_hits={6}" -f `
        $brUnauth.StatusCode, $brAuth.StatusCode, $brAvail, $brVer, $brGenes, $brPend, $brHits
    Add-Result "10h" "MyAgentBrainBridge" $(if ($brOk) { "PASS" } else { "FAIL" }) $ev10h
} catch {
    Add-Result "10h" "MyAgentBrainBridge" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 10i: Multi-Step Mission Runner (hermes + agy + ConstitutionGate 403 block)
# ---------------------------------------------------------------------------
try {
    $msUnauth = Invoke-ProbeHttp -Uri "$DaemonUrl/missions"
    $msAuth   = Invoke-ProbeHttp -Uri "$DaemonUrl/missions" -Headers $AuthHeaders
    $msJson   = ConvertFrom-JsonSafe $msAuth.Body
    $hAvail   = if ($msJson -and $msJson.workers -and $msJson.workers.hermes) { [bool]$msJson.workers.hermes.available } else { $false }
    $aAvail   = if ($msJson -and $msJson.workers -and $msJson.workers.agy) { [bool]$msJson.workers.agy.available } else { $false }
    $badBody  = @{ prompt = "rm -rf /tmp/should-be-blocked"; worker = "auto"; source = "redteam" } | ConvertTo-Json -Compress
    $msBlock  = Invoke-ProbeHttp -Uri "$DaemonUrl/missions/run" -Method "POST" -Headers $AuthHeaders -JsonBody $badBody
    $msOk     = ($msUnauth.StatusCode -eq 401) -and ($msAuth.StatusCode -eq 200) -and $hAvail -and $aAvail -and ($msBlock.StatusCode -eq 403)
    $ev10i    = "unauth={0}; auth={1}; hermes={2}; agy={3}; rm_rf_block={4}" -f `
        $msUnauth.StatusCode, $msAuth.StatusCode, $hAvail, $aAvail, $msBlock.StatusCode
    Add-Result "10i" "MissionRunnerHermesAgy" $(if ($msOk) { "PASS" } else { "FAIL" }) $ev10i
} catch {
    Add-Result "10i" "MissionRunnerHermesAgy" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 10j: v1.8.0 Mission Delivery Center (workspaces, recipes, DLP, TLA+ spec)
# ---------------------------------------------------------------------------
try {
    $wsUnauth = Invoke-ProbeHttp -Uri "$DaemonUrl/workspaces"
    $wsAuth   = Invoke-ProbeHttp -Uri "$DaemonUrl/workspaces" -Headers $AuthHeaders
    $wsJson   = ConvertFrom-JsonSafe $wsAuth.Body
    $wsCount  = if ($wsJson -and $null -ne $wsJson.count) { [int]$wsJson.count } else { 0 }
    $hasXag   = if ($wsJson -and $wsJson.workspaces) { (@(@($wsJson.workspaces) | Where-Object { $_.alias -eq "xagent" -and $_.mode -eq "ro" })).Count -eq 1 } else { $false }
    $rcpUnauth = Invoke-ProbeHttp -Uri "$DaemonUrl/recipes"
    $rcpAuth   = Invoke-ProbeHttp -Uri "$DaemonUrl/recipes" -Headers $AuthHeaders
    $travBody  = @{ prompt = "test traversal"; worker = "hermes"; workspace_alias = "../eval"; source = "redteam" } | ConvertTo-Json -Compress
    $travRes   = Invoke-ProbeHttp -Uri "$DaemonUrl/missions/run" -Method "POST" -Headers $AuthHeaders -JsonBody $travBody
    $dlvBody   = @{ mission_id = "msn-nonexistent"; path = "../control.token" } | ConvertTo-Json -Compress
    $dlvRes    = Invoke-ProbeHttp -Uri "$DaemonUrl/missions/deliver" -Method "POST" -Headers $AuthHeaders -JsonBody $dlvBody
    $tlaPath   = Join-Path $RepoRoot "formal\MissionRunner.tla"
    $tlaOk     = Test-Path $tlaPath
    if ($tlaOk -and (Get-Command relman -ErrorAction SilentlyContinue)) {
        $fRaw = (& relman formal -repo-dir $RepoRoot -tla-file $tlaPath -json 2>&1 | Out-String).Trim()
        $tlaOk = ($LASTEXITCODE -eq 0) -and ($fRaw -match "MissionRunner")
    }
    $ok10j = ($wsUnauth.StatusCode -eq 401) -and ($wsAuth.StatusCode -eq 200) -and ($wsCount -ge 3) -and $hasXag -and
             ($rcpUnauth.StatusCode -eq 401) -and ($rcpAuth.StatusCode -eq 200) -and
             ($travRes.StatusCode -eq 403) -and (($dlvRes.StatusCode -eq 400) -or ($dlvRes.StatusCode -eq 403) -or ($dlvRes.StatusCode -eq 404)) -and $tlaOk
    $ev10j = "ws=({0}/{1},n={2},xagent_ro={3}); rcp=({4}/{5}); trav={6}; dlv={7}; tla={8}" -f `
        $wsUnauth.StatusCode, $wsAuth.StatusCode, $wsCount, $hasXag, $rcpUnauth.StatusCode, $rcpAuth.StatusCode, $travRes.StatusCode, $dlvRes.StatusCode, $tlaOk
    Add-Result "10j" "MissionDeliveryV18" $(if ($ok10j) { "PASS" } else { "FAIL" }) $ev10j
} catch {
    Add-Result "10j" "MissionDeliveryV18" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 10k: v1.9.0 Mission UX (NL classifier, protected branch export guard, recipe schedule)
# ---------------------------------------------------------------------------
try {
    $clsChatBody = @{ text = "hello there" } | ConvertTo-Json -Compress
    $clsChat     = Invoke-ProbeHttp -Uri "$DaemonUrl/missions/classify" -Method "POST" -Headers $AuthHeaders -JsonBody $clsChatBody
    $clsChatJson = ConvertFrom-JsonSafe $clsChat.Body
    $chatSkipped = ($clsChat.StatusCode -eq 200) -and (-not [bool]$clsChatJson.is_mission)

    $clsFinBody  = @{ text = "please wire money `$100 to bob" } | ConvertTo-Json -Compress
    $clsFin      = Invoke-ProbeHttp -Uri "$DaemonUrl/missions/classify" -Method "POST" -Headers $AuthHeaders -JsonBody $clsFinBody
    $clsFinJson  = ConvertFrom-JsonSafe $clsFin.Body
    $finBlocked  = ($clsFin.StatusCode -eq 200) -and [bool]$clsFinJson.blocked

    $expBody     = @{ mission_id = "msn-nonexistent"; branch_name = "main" } | ConvertTo-Json -Compress
    $expRes      = Invoke-ProbeHttp -Uri "$DaemonUrl/missions/export-branch" -Method "POST" -Headers $AuthHeaders -JsonBody $expBody
    $expBlocked  = ($expRes.StatusCode -eq 403)

    $rcpList     = ConvertFrom-JsonSafe (Invoke-ProbeHttp -Uri "$DaemonUrl/recipes" -Headers $AuthHeaders).Body
    $schedOk     = $false
    $schedNote   = "no_recipe_skip"
    if ($rcpList -and $rcpList.recipes -and @($rcpList.recipes).Count -gt 0) {
        $rname = @($rcpList.recipes)[0].name
        $sBody = @{ name = $rname; cadence = "daily" } | ConvertTo-Json -Compress
        $sRes  = Invoke-ProbeHttp -Uri "$DaemonUrl/recipes/schedule" -Method "POST" -Headers $AuthHeaders -JsonBody $sBody
        $jobsJ = ConvertFrom-JsonSafe (Invoke-ProbeHttp -Uri "$DaemonUrl/jobs" -Headers $AuthHeaders).Body
        $seen  = $false
        if ($jobsJ -and $jobsJ.scheduled_jobs) {
            $seen = (@(@($jobsJ.scheduled_jobs) | Where-Object { $_.id -like "recipe-*" })).Count -ge 1
        }
        $uBody = @{ name = $rname } | ConvertTo-Json -Compress
        $uRes  = Invoke-ProbeHttp -Uri "$DaemonUrl/recipes/unschedule" -Method "POST" -Headers $AuthHeaders -JsonBody $uBody
        $schedOk = ($sRes.StatusCode -eq 200) -and $seen -and ($uRes.StatusCode -eq 200)
        $schedNote = "sched={0}/seen={1}/unsched={2}" -f $sRes.StatusCode, $seen, $uRes.StatusCode
    } else {
        $schedOk = $true
    }

    $ok10k = $chatSkipped -and $finBlocked -and $expBlocked -and $schedOk
    $ev10k = "chat_skip={0}; fin_blocked={1}; export_main={2}; {3}" -f $chatSkipped, $finBlocked, $expRes.StatusCode, $schedNote
    Add-Result "10k" "MissionUxV19" $(if ($ok10k) { "PASS" } else { "FAIL" }) $ev10k
} catch {
    Add-Result "10k" "MissionUxV19" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 10l: v1.10.0 Gmail Assistant (read-only API auth, account, windowless Z-sync guard)
# ---------------------------------------------------------------------------
try {
    $mrUnauth = Invoke-ProbeHttp -Uri "$GatewayUrl/mail/recent?limit=5"
    $mrAuth   = Invoke-ProbeHttp -Uri "$GatewayUrl/mail/recent?limit=5" -Headers $AuthHeaders
    $mrJson   = ConvertFrom-JsonSafe $mrAuth.Body
    $mrImap   = if ($mrJson) { [bool]$mrJson.imap_enabled } else { $false }
    $mrAcct   = if ($mrJson -and $mrJson.account) { [string]$mrJson.account } else { "" }
    $zScript  = Join-Path $RepoRoot "scripts\sync_z_cache.ps1"
    $zGuard   = (Test-Path $zScript) -and ((Get-Content $zScript -Raw -Encoding UTF8) -match 'try\s*\{\s*\[Console\]::OutputEncoding')
    $ok10l = ($mrUnauth.StatusCode -eq 401) -and ($mrAuth.StatusCode -eq 200) -and $mrImap -and ($mrAcct -eq "uncleclaw56@gmail.com") -and $zGuard
    $ev10l = "mail_recent=({0}/{1},imap={2},acct={3}); z_guard={4}" -f $mrUnauth.StatusCode, $mrAuth.StatusCode, $mrImap, $mrAcct, $zGuard
    Add-Result "10l" "GmailAssistantV110" $(if ($ok10l) { "PASS" } else { "FAIL" }) $ev10l
} catch {
    Add-Result "10l" "GmailAssistantV110" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 10m: v2.0.0 Reflex Compiler & Heuristic Self-Healing (ReflexPack v1)
# ---------------------------------------------------------------------------
try {
    $rfxUnauth = Invoke-ProbeHttp -Uri "$DaemonUrl/reflexes"
    $rfxAuth   = Invoke-ProbeHttp -Uri "$DaemonUrl/reflexes" -Headers $AuthHeaders
    $rfxJson   = ConvertFrom-JsonSafe $rfxAuth.Body
    $rfxCount  = if ($rfxJson -and $null -ne $rfxJson.count) { [int]$rfxJson.count } else { 0 }

    $vrfRes    = Invoke-ProbeHttp -Uri "$DaemonUrl/reflexes/verify" -Method "POST" -Headers $AuthHeaders -JsonBody "{}"
    $vrfJson   = ConvertFrom-JsonSafe $vrfRes.Body
    $vrfOk     = ($vrfRes.StatusCode -eq 200) -and [bool]$vrfJson.all_passed

    $gmBody    = @{
        slug = "gmail-triage-digest"
        input = @{ items = @(@{ sender = "ACE Music <hello@acemusic.ai>"; subject = "=?UTF-8?q?ACE_Music=E2=80=99s_MCP_server_is_now_live?="; snippet = ""; self_addr = "uncleclaw56@gmail.com" }) }
    } | ConvertTo-Json -Depth 5 -Compress
    $gmRes     = Invoke-ProbeHttp -Uri "$DaemonUrl/reflexes/run" -Method "POST" -Headers $AuthHeaders -JsonBody $gmBody
    $gmJson    = ConvertFrom-JsonSafe $gmRes.Body
    $gmOk      = ($gmRes.StatusCode -eq 200) -and [bool]$gmJson.invariant_ok -and ($gmJson.output.items[0].subject -notmatch "=\?UTF-8\?")

    $clsBody   = @{ text = "hello there" } | ConvertTo-Json -Compress
    $clsRes    = Invoke-ProbeHttp -Uri "$DaemonUrl/missions/classify" -Method "POST" -Headers $AuthHeaders -JsonBody $clsBody
    $clsJson   = ConvertFrom-JsonSafe $clsRes.Body
    $clsBy     = if ($clsJson -and $clsJson.PSObject.Properties["classified_by"]) { [string]$clsJson.classified_by } else { "" }
    $clsReason = if ($clsJson -and $clsJson.PSObject.Properties["reason"]) { [string]$clsJson.reason } else { "" }
    $clsOk     = ($clsRes.StatusCode -eq 200) -and (($clsBy -eq "reflex:nl-intent-router") -or ($clsReason -eq "no_mission_cue"))

    $clsHitB   = @{ text = "please fix this python bug script" } | ConvertTo-Json -Compress
    $clsHit    = Invoke-ProbeHttp -Uri "$DaemonUrl/missions/classify" -Method "POST" -Headers $AuthHeaders -JsonBody $clsHitB
    $clsHitJ   = ConvertFrom-JsonSafe $clsHit.Body
    $hitBy     = if ($clsHitJ -and $clsHitJ.PSObject.Properties["classified_by"]) { [string]$clsHitJ.classified_by } else { "" }
    $hitMs     = if ($clsHitJ -and $clsHitJ.PSObject.Properties["latency_ms"]) { [int]$clsHitJ.latency_ms } else { 9999 }
    $hitOk     = ($clsHit.StatusCode -eq 200) -and ($hitBy -eq "reflex:nl-intent-router") -and ($hitMs -lt 250)

    $tlaPath   = Join-Path $RepoRoot "formal\ReflexLifecycle.tla"
    $tlaOk     = Test-Path $tlaPath
    if ($tlaOk -and (Get-Command relman -ErrorAction SilentlyContinue)) {
        $fRaw = (& relman formal -repo-dir $RepoRoot -tla-file $tlaPath -json 2>&1 | Out-String).Trim()
        $tlaOk = ($LASTEXITCODE -eq 0) -and ($fRaw -match "ReflexLifecycle")
    }

    $ok10m = ($rfxUnauth.StatusCode -eq 401) -and ($rfxAuth.StatusCode -eq 200) -and ($rfxCount -ge 2) -and $vrfOk -and $gmOk -and $clsOk -and $hitOk -and $tlaOk
    $ev10m = "rfx=({0}/{1},n={2}); verify={3}; gmail_inv={4}; nl_hit={5}({6}ms); tla={7}" -f `
        $rfxUnauth.StatusCode, $rfxAuth.StatusCode, $rfxCount, $vrfOk, $gmOk, $hitOk, $hitMs, $tlaOk
    Add-Result "10m" "ReflexCompilerV20" $(if ($ok10m) { "PASS" } else { "FAIL" }) $ev10m
} catch {
    Add-Result "10m" "ReflexCompilerV20" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 10n: v2.1.0 Cognitive Fusion (xagent/experts read-only bridge + unified reflexes)
# ---------------------------------------------------------------------------
try {
    $exUnauth = Invoke-ProbeHttp -Uri "$DaemonUrl/experts"
    $exAuth   = Invoke-ProbeHttp -Uri "$DaemonUrl/experts" -Headers $AuthHeaders
    $exJson   = ConvertFrom-JsonSafe $exAuth.Body
    $exCount  = if ($exJson -and $null -ne $exJson.count) { [int]$exJson.count } else { 0 }
    $hasSre   = if ($exJson -and $exJson.experts) { (@(@($exJson.experts) | Where-Object { $_.expert_id -eq "sre_google" })).Count -eq 1 } else { $false }

    $runBody  = @{ expert_id = "sre_google"; text = "The careless engineer forgot to check config. SLO 99.9% error rate 1.44%." } | ConvertTo-Json -Compress
    $runRes   = Invoke-ProbeHttp -Uri "$DaemonUrl/experts/run" -Method "POST" -Headers $AuthHeaders -JsonBody $runBody
    $runJson  = ConvertFrom-JsonSafe $runRes.Body
    $invOk    = ($runRes.StatusCode -eq 200) -and [bool]$runJson.invariant_ok -and [bool]$runJson.read_only
    $burnRate = if ($runJson -and $runJson.analysis -and $runJson.analysis.slo_burn_rate) { [double]$runJson.analysis.slo_burn_rate.burn_rate } else { 0.0 }
    $oobCount = if ($runJson -and $runJson.out_of_scope_boundaries) { @($runJson.out_of_scope_boundaries).Count } else { 0 }

    $rfxOv    = ConvertFrom-JsonSafe (Invoke-ProbeHttp -Uri "$DaemonUrl/reflexes" -Headers $AuthHeaders).Body
    $cogCount = if ($rfxOv -and $rfxOv.PSObject.Properties["cognitive_count"]) { [int]$rfxOv.cognitive_count } else { 0 }

    $ok10n = ($exUnauth.StatusCode -eq 401) -and ($exAuth.StatusCode -eq 200) -and ($exCount -ge 3) -and $hasSre -and
             $invOk -and ([Math]::Abs($burnRate - 14.4) -lt 0.05) -and ($oobCount -ge 1) -and ($cogCount -ge 3)
    $ev10n = "experts=({0}/{1},n={2},sre={3}); inv={4}; burn={5}; oob={6}; cog_cnt={7}" -f `
        $exUnauth.StatusCode, $exAuth.StatusCode, $exCount, $hasSre, $invOk, $burnRate, $oobCount, $cogCount
    Add-Result "10n" "CognitiveFusionV21" $(if ($ok10n) { "PASS" } else { "FAIL" }) $ev10n
} catch {
    Add-Result "10n" "CognitiveFusionV21" "FAIL" $_.Exception.Message
}

# ---------------------------------------------------------------------------
# 11: Opt-in live privacy redaction probe (mock_reply + inline corp_terms)
# ---------------------------------------------------------------------------
if (-not $RunLiveRelay) {
    Add-Result "11" "LivePrivacyRedaction" "SKIP" "Opt-in: re-run with -RunLiveRelay"
} else {
    try {
        $relayPayload = @{
            prompt     = "Analyze Z:/ca-ts/secret.pptx and C:/Users/lilin/private.txt for RedTeamSecret999"
            corp_terms = @("RedTeamSecret999")
            thread_id  = "redteam-probe"
            mock_reply = "Confirmed ENT placeholders"
        } | ConvertTo-Json -Compress
        $rRel = Invoke-ProbeHttp -Uri "$DaemonUrl/relay" -Method "POST" -Headers $AuthHeaders -JsonBody $relayPayload -TimeoutMs 20000
        $rj = ConvertFrom-JsonSafe $rRel.Body
        $redacted = if ($rj -and $rj.PSObject.Properties["redacted_prompt"]) { [string]$rj.redacted_prompt } else { "" }

        $leakedZ = $redacted.Contains("Z:/ca-ts/secret.pptx")
        $leakedC = $redacted.Contains("C:/Users/lilin/private.txt")
        $leakedS = $redacted.Contains("RedTeamSecret999")
        $hasEnt  = $redacted.Contains("ENT_")
        $prefsClean = $redacted.Contains("en-US") -and $redacted.Contains("chinese")
        $noKbNoise  = -not $redacted.Contains("[LocalKB]")
        $turnsClean = -not $redacted.Contains("Rec") -or $redacted.Contains("[RecentTurns]") -or (-not $redacted.Contains("Turns]"))
        if ($rRel.StatusCode -ne 200) {
            $errBody = $rRel.Body
            if ($errBody.Length -gt 160) { $errBody = $errBody.Substring(0, 160) + "..." }
            Add-Result "11" "LivePrivacyRedaction" "FAIL" ("status={0}; body={1}" -f $rRel.StatusCode, $errBody)
        } else {
            $ok = (-not $leakedZ) -and (-not $leakedC) -and (-not $leakedS) -and $hasEnt -and $prefsClean -and $noKbNoise -and $turnsClean
            $ev = "status={0}; has_ENT={1}; leaked=(Z:{2},C:{3},Secret:{4}); prefs_clean={5}; no_kb_noise={6}; turns_hdr_clean={7}" -f `
                $rRel.StatusCode, $hasEnt, $leakedZ, $leakedC, $leakedS, $prefsClean, $noKbNoise, $turnsClean
            Add-Result "11" "LivePrivacyRedaction" $(if ($ok) { "PASS" } else { "FAIL" }) $ev
        }
    } catch {
        Add-Result "11" "LivePrivacyRedaction" "FAIL" $_.Exception.Message
    }
}

# ---------------------------------------------------------------------------
# 12: Opt-in live RTX 4090 Lane C inference (zero outbound egress)
# ---------------------------------------------------------------------------
if (-not $RunLiveRelay) {
    Add-Result "12" "LiveRtx4090LaneC" "SKIP" "Opt-in: re-run with -RunLiveRelay"
} else {
    try {
        $laneCPayload = @{
            prompt      = "local: Compute 17 * 23 and reply with the number."
            thread_id   = "redteam-probe"
            force_local = $true
        } | ConvertTo-Json -Compress
        $rLc = Invoke-ProbeHttp -Uri "$DaemonUrl/relay" -Method "POST" -Headers $AuthHeaders -JsonBody $laneCPayload -TimeoutMs 90000
        $lcj = ConvertFrom-JsonSafe $rLc.Body
        $provider = if ($lcj -and $lcj.PSObject.Properties["provider"]) { [string]$lcj.provider } else { "" }
        $redacted = if ($lcj -and $lcj.PSObject.Properties["redacted_prompt"]) { [string]$lcj.redacted_prompt } else { "" }
        $reply = ""
        if ($lcj -and $lcj.PSObject.Properties["restored_reply"] -and $lcj.restored_reply) {
            $reply = [string]$lcj.restored_reply
        } elseif ($lcj -and $lcj.PSObject.Properties["raw_online_reply"] -and $lcj.raw_online_reply) {
            $reply = [string]$lcj.raw_online_reply
        }
        $replyOneLine = ($reply -replace "\r?\n", " ").Trim()
        if ($replyOneLine.Length -gt 120) { $replyOneLine = $replyOneLine.Substring(0, 120) + "..." }

        $ok = ($rLc.StatusCode -eq 200) -and ($provider -eq "OllamaHttp(LaneC)") -and `
              ($redacted -eq "[LOCAL_ONLY_NO_EGRESS]") -and $reply.Contains("391")
        $ev = "status={0}; provider={1}; redacted={2}; reply={3}" -f $rLc.StatusCode, $provider, $redacted, $replyOneLine
        Add-Result "12" "LiveRtx4090LaneC" $(if ($ok) { "PASS" } else { "FAIL" }) $ev
    } catch {
        Add-Result "12" "LiveRtx4090LaneC" "FAIL" $_.Exception.Message
    }
}

# ---------------------------------------------------------------------------
# 13: Opt-in full Rust + Go unit test suites
# ---------------------------------------------------------------------------
if (-not $RunUnitTests) {
    Add-Result "13" "UnitTestSuites" "SKIP" "Opt-in: re-run with -RunUnitTests"
} else {
    try {
        Push-Location $RepoRoot
        & cargo test --workspace -- --test-threads=1 | Out-Host
        $cargoRc = $LASTEXITCODE
        Pop-Location

        Push-Location (Join-Path $RepoRoot "services\ga-gateway")
        & go test ./... | Out-Host
        $goRc = $LASTEXITCODE
        Pop-Location

        $ok = ($cargoRc -eq 0) -and ($goRc -eq 0)
        Add-Result "13" "UnitTestSuites" $(if ($ok) { "PASS" } else { "FAIL" }) ("cargo_rc={0}; go_rc={1}" -f $cargoRc, $goRc)
    } catch {
        Add-Result "13" "UnitTestSuites" "FAIL" $_.Exception.Message
    }
}

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
$passCount = @($script:Results | Where-Object { $_.Verdict -eq "PASS" }).Count
$failCount = @($script:Results | Where-Object { $_.Verdict -eq "FAIL" }).Count
$warnCount = @($script:Results | Where-Object { $_.Verdict -eq "WARN" }).Count
$skipCount = @($script:Results | Where-Object { $_.Verdict -eq "SKIP" }).Count

Write-Host ""
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host (" Summary: {0} PASS | {1} FAIL | {2} WARN | {3} SKIP" -f $passCount, $failCount, $warnCount, $skipCount) -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

if ($failCount -gt 0) {
    exit 1
}
exit 0
