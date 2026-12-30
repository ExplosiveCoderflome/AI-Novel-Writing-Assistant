//! Read-only PowerShell host probes for Aegis posture, outbound TCP/DNS, and file metadata.
//! Never mutates Windows Defender, Firewall, or user files.

use ga_core::security::ExposedRule;
use serde::Deserialize;
use serde_json::Value;
use std::collections::BTreeSet;
use std::path::Path;
use std::process::Command;

#[derive(Debug, Default)]
pub struct RawPostureSnapshot {
    pub defender_enabled: bool,
    pub tamper_protected: bool,
    pub signature_age_days: i64,
    pub firewall_all_enabled: bool,
    pub exposed_rules: Vec<ExposedRule>,
    pub persistence_entries: BTreeSet<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TcpProcEntry {
    #[serde(default)]
    pub pid: u32,
    #[serde(default)]
    pub proc_name: String,
    #[serde(default)]
    pub exe_path: String,
    #[serde(default)]
    pub cmdline: String,
    #[serde(default)]
    pub remote_ip: String,
    #[serde(default)]
    pub remote_port: u16,
}

#[derive(Debug, Default)]
pub struct NetworkDnsSnapshot {
    pub connections: Vec<TcpProcEntry>,
    pub dns_entries: Vec<String>,
}

#[derive(Debug, Default)]
pub struct FileMetaProbe {
    pub has_motw: bool,
    pub signed_valid: Option<bool>,
}

fn run_ps_json(script: &str) -> Option<Value> {
    #[cfg(not(windows))]
    {
        let _ = script;
        return None;
    }
    #[cfg(windows)]
    {
        let mut cmd = Command::new("powershell");
        crate::no_window(&mut cmd);
        let out = cmd
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if text.is_empty() {
            return None;
        }
        serde_json::from_str::<Value>(&text).ok()
    }
}

pub fn collect_host_posture_raw() -> RawPostureSnapshot {
    let script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$mp = Get-MpComputerStatus
$defOk = [bool]($mp -and $mp.AntivirusEnabled -and $mp.RealTimeProtectionEnabled)
$tamper = [bool]($mp -and $mp.IsTamperProtected)
$sigAge = if ($mp) { [int64]$mp.AntivirusSignatureAge } else { -1 }
$fws = @(Get-NetFirewallProfile)
$fwOk = ($fws.Count -gt 0) -and (-not ($fws | Where-Object { -not $_.Enabled }))
$ports = @('11434','3389','445')
$exposed = @()
Get-NetFirewallRule -Enabled True -Direction Inbound -Action Allow | ForEach-Object {
  $pf = $_ | Get-NetFirewallPortFilter
  if (-not $pf) { return }
  $lp = @($pf.LocalPort | ForEach-Object { [string]$_ })
  $hit = $null
  foreach ($p in $ports) { if ($lp -contains $p) { $hit = $p; break } }
  if (-not $hit) { return }
  $af = $_ | Get-NetFirewallAddressFilter
  $rem = if ($af) { (@($af.RemoteAddress) -join ',') } else { 'Any' }
  $prof = [string]$_.Profile
  $isBroad = ($prof -match 'Any|Public') -or ($rem -eq 'Any')
  if ($hit -eq '445' -and $prof -eq 'Private') { $isBroad = $false }
  if ($isBroad) {
    $rec = if ($hit -eq '445') { 'Disable Public SMB rule; keep Private SMB enabled' } else { 'Scope to Profile=Private and RemoteAddress=100.64.0.0/10,LocalSubnet' }
    $exposed += [pscustomobject]@{
      name = [string]$_.Name
      display_name = [string]$_.DisplayName
      profile = $prof
      local_port = $hit
      remote_address = $rem
      recommendation = $rec
    }
  }
}
$pers = @()
foreach ($rk in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Run','HKLM:\Software\Microsoft\Windows\CurrentVersion\Run')) {
  $props = Get-ItemProperty -Path $rk
  if ($props) {
    $props.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | ForEach-Object { $pers += "$rk::$($_.Name)" }
  }
}
$startup = [Environment]::GetFolderPath('Startup')
if (Test-Path $startup) { Get-ChildItem -Path $startup -File | ForEach-Object { $pers += "Startup::$($_.Name)" } }
[pscustomobject]@{
  defender_enabled = $defOk
  tamper_protected = $tamper
  signature_age_days = $sigAge
  firewall_all_enabled = $fwOk
  exposed_rules = $exposed
  persistence = @($pers | Sort-Object -Unique)
} | ConvertTo-Json -Depth 4 -Compress
"#;
    let Some(val) = run_ps_json(script) else {
        return RawPostureSnapshot::default();
    };
    let mut snap = RawPostureSnapshot {
        defender_enabled: val.get("defender_enabled").and_then(|v| v.as_bool()).unwrap_or(false),
        tamper_protected: val.get("tamper_protected").and_then(|v| v.as_bool()).unwrap_or(false),
        signature_age_days: val.get("signature_age_days").and_then(|v| v.as_i64()).unwrap_or(-1),
        firewall_all_enabled: val.get("firewall_all_enabled").and_then(|v| v.as_bool()).unwrap_or(false),
        exposed_rules: Vec::new(),
        persistence_entries: BTreeSet::new(),
    };
    if let Some(arr) = val.get("exposed_rules").and_then(|v| v.as_array()) {
        for item in arr {
            if let Ok(r) = serde_json::from_value::<ExposedRule>(item.clone()) {
                snap.exposed_rules.push(r);
            }
        }
    }
    if let Some(arr) = val.get("persistence").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(s) = item.as_str() {
                snap.persistence_entries.insert(s.to_string());
            }
        }
    }
    snap
}

pub fn collect_network_and_dns() -> NetworkDnsSnapshot {
    let script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$procMap = @{}
Get-CimInstance Win32_Process | ForEach-Object {
  $procMap[[uint32]$_.ProcessId] = @{
    name = [string]$_.Name
    path = [string]$_.ExecutablePath
    cmd  = [string]$_.CommandLine
  }
}
$conns = @()
Get-NetTCPConnection -State Established | ForEach-Object {
  $rip = [string]$_.RemoteAddress
  if ($rip -in @('127.0.0.1','::1','0.0.0.0','::')) { return }
  $pidVal = [uint32]$_.OwningProcess
  $info = $procMap[$pidVal]
  $conns += [pscustomobject]@{
    pid = $pidVal
    proc_name = if ($info) { $info.name } else { '' }
    exe_path = if ($info) { $info.path } else { '' }
    cmdline = if ($info -and $info.cmd.Length -gt 280) { $info.cmd.Substring(0,280) } elseif ($info) { $info.cmd } else { '' }
    remote_ip = $rip
    remote_port = [uint16]$_.RemotePort
  }
}
$dns = @(Get-DnsClientCache | Where-Object { $_.Entry } | Select-Object -ExpandProperty Entry -Unique | Select-Object -First 200)
[pscustomobject]@{ connections = $conns; dns = $dns } | ConvertTo-Json -Depth 4 -Compress
"#;
    let Some(val) = run_ps_json(script) else {
        return NetworkDnsSnapshot::default();
    };
    let mut out = NetworkDnsSnapshot::default();
    if let Some(arr) = val.get("connections").and_then(|v| v.as_array()) {
        for item in arr {
            if let Ok(entry) = serde_json::from_value::<TcpProcEntry>(item.clone()) {
                out.connections.push(entry);
            }
        }
    }
    if let Some(arr) = val.get("dns").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(s) = item.as_str() {
                out.dns_entries.push(s.to_string());
            }
        }
    }
    out
}

pub fn inspect_file_metadata(path: &Path) -> FileMetaProbe {
    let mut meta = FileMetaProbe::default();
    #[cfg(windows)]
    {
        let ads = format!("{}:Zone.Identifier", path.to_string_lossy());
        if let Ok(txt) = std::fs::read_to_string(&ads) {
            if txt.contains("ZoneId=3") || txt.contains("ZoneId=4") {
                meta.has_motw = true;
            }
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if matches!(ext.as_str(), "exe" | "msi" | "dll" | "ps1" | "bat" | "cmd" | "vbs" | "scr") {
            let escaped = path.to_string_lossy().replace('\'', "''");
            let script = format!(
                "$s = Get-AuthenticodeSignature -LiteralPath '{escaped}' -ErrorAction SilentlyContinue; if ($s) {{ [pscustomobject]@{{ status = [string]$s.Status }} | ConvertTo-Json -Compress }}"
            );
            if let Some(val) = run_ps_json(&script) {
                if let Some(st) = val.get("status").and_then(|v| v.as_str()) {
                    meta.signed_valid = Some(st.eq_ignore_ascii_case("Valid"));
                }
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = path;
    }
    meta
}
