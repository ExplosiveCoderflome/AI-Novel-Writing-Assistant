//! Live descriptor inventory for continuous background periodic loops across
//! `ga-daemon.exe`, `ga-tray.exe`, and `ga-gateway.exe`.

use crate::ipc::ControlState;
use chrono::Utc;
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::sync::Arc;

pub fn build_background_loops(state: &Arc<ControlState>) -> Vec<Value> {
    let now = Utc::now().timestamp();
    let halted = state.halted.load(Ordering::SeqCst);
    let paused = state.autonomy.paused.load(Ordering::SeqCst);
    let cycles = state.autonomy.cycles_completed.load(Ordering::SeqCst);
    let workers = state.autonomy.active_workers.load(Ordering::SeqCst);
    let last_tick = state.autonomy.last_tick_utc.lock().ok().and_then(|g| g.clone());

    let (cb_active, cb_secs, cb_clears, canaries, bad_ips, open_alerts, resp_mode, posture_score, def_on, fw_on, rec_cnt) =
        if let Ok(sec) = state.security.lock() {
            let open = sec
                .alerts
                .iter()
                .filter(|a| a.status == "open" || a.status == "suspended")
                .count();
            (
                sec.policy.is_clipboard_active(now),
                sec.policy.clipboard_clear_after_secs,
                sec.clipboard_clears_count,
                sec.canaries.len(),
                sec.policy.known_bad_ips.len(),
                open,
                sec.policy.response_mode.clone(),
                sec.posture.score,
                sec.posture.defender_enabled,
                sec.posture.firewall_all_enabled,
                sec.posture.hardening_recommendations.len(),
            )
        } else {
            (false, 60, 0, 0, 0, 0, "unknown".into(), 0, false, false, 0)
        };

    let rss_enabled = std::env::var("GA_FEED_URLS")
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    let imap_enabled = std::env::var("GA_IMAP_HOST")
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);

    vec![
        json!({
            "kind_type": "loop", "id": "loop-autonomy-scheduler", "process": "ga-daemon.exe",
            "title_zh": "定时调度主循环", "title": "Autonomy Scheduler Tick",
            "cadence_human": "每 30 秒", "status": if halted { "halted" } else if paused { "paused" } else { "running" },
            "what_it_runs_zh": "检查所有定时任务是否到点、处理持久收件箱（event_inbox）、续租控制锁并在触发 Brier 刹车时生成拍板卡片。",
            "what_it_runs": "Ticks every 30s to renew the scheduler lease, drain event_inbox, check Brier brake, and dispatch due autonomy targets.",
            "script_or_module": "crates/ga-daemon/src/autonomy.rs",
            "live_result_zh": format!("累计完成 {cycles} 轮 | 活跃工作线程 {workers}/2"),
            "live_state": {"cycles_completed": cycles, "active_workers": workers, "last_tick_utc": last_tick, "paused": paused, "halted": halted},
        }),
        json!({
            "kind_type": "loop", "id": "loop-aegis-clipboard", "process": "ga-daemon.exe",
            "title_zh": "剪贴板防偷窥守卫", "title": "Aegis Clipboard Guard",
            "cadence_human": "每 3 秒", "status": if cb_active { "running" } else { "paused" },
            "what_it_runs_zh": "监控剪贴板中疑似密码/密钥的 SHA-256 指纹，超时（默认 60 秒）自动清空防止其他软件偷读。",
            "what_it_runs": "Tracks secret-like clipboard content by SHA-256 and clears it after the configured timeout (default 60s).",
            "script_or_module": "crates/ga-daemon/src/security_sentinel.rs",
            "live_result_zh": format!("{} | 阈值 {cb_secs}s | 已自动清空 {cb_clears} 次", if cb_active { "守护中" } else { "已暂停" }),
            "live_state": {"clipboard_active_now": cb_active, "clear_after_secs": cb_secs, "clears_count": cb_clears},
        }),
        json!({
            "kind_type": "loop", "id": "loop-aegis-canary-downloads", "process": "ga-daemon.exe",
            "title_zh": "假密钥蜜罐与下载目录扫描", "title": "Aegis Canary & Downloads Watch",
            "cadence_human": "每 15 秒", "status": "running",
            "what_it_runs_zh": "监测 3 个假密钥诱饵文件的 NTFS 读取时间跳变及真实密钥元数据，并扫描新下载文件的来源标记、签名、Defender 与隐藏指令。",
            "what_it_runs": "Watches honey-token decoy NTFS atime jumps, key metadata, and downloaded files for MOTW, Authenticode, MpCmdRun, and invisible Unicode injections.",
            "script_or_module": "crates/ga-daemon/src/security_sentinel.rs",
            "live_result_zh": format!("布防诱饵与监控点 {canaries} 个"),
            "live_state": {"canaries_armed": canaries},
        }),
        json!({
            "kind_type": "loop", "id": "loop-aegis-network-dns", "process": "ga-daemon.exe",
            "title_zh": "可疑外连与 DNS 隧道监控", "title": "Aegis Outbound & DNS Watch",
            "cadence_human": "每 30 秒", "status": "running",
            "what_it_runs_zh": "对照公开黑客控制服务器 IP 黑名单与高熵异常 DNS 子域名，仅在高危时推送 Telegram 并支持一键冻结进程。",
            "what_it_runs": "Checks active outbound sockets against known bad C2 IPs and scans DNS cache for high-entropy tunneling subdomains.",
            "script_or_module": "crates/ga-daemon/src/security_sentinel.rs",
            "live_result_zh": format!("黑名单 IP {bad_ips} 条 | 待处理告警 {open_alerts} 条（模式 {resp_mode}）"),
            "live_state": {"known_bad_ips_count": bad_ips, "open_alerts_count": open_alerts, "response_mode": resp_mode},
        }),
        json!({
            "kind_type": "loop", "id": "loop-aegis-posture", "process": "ga-daemon.exe",
            "title_zh": "电脑安全态势巡检", "title": "Aegis Host Posture Refresh",
            "cadence_human": "每 30 分钟", "status": "running",
            "what_it_runs_zh": "定期重检 Windows Defender、防火墙、自启持久化与高危暴露端口，更新 0–100 安全评分。",
            "what_it_runs": "Refreshes Windows Defender, Firewall profiles, persistence hooks, and exposed port score every 30 minutes.",
            "script_or_module": "crates/ga-daemon/src/security_sentinel.rs",
            "live_result_zh": format!("评分 {posture_score}/100 | Defender={} | 防火墙={} | 建议 {rec_cnt} 条", if def_on { "开" } else { "关" }, if fw_on { "开" } else { "关" }),
            "live_state": {"score": posture_score, "defender_enabled": def_on, "firewall_all_enabled": fw_on, "recommendations_count": rec_cnt},
        }),
        json!({
            "kind_type": "loop", "id": "loop-tray-watchdog", "process": "ga-tray.exe",
            "title_zh": "托盘看门狗与崩溃回滚", "title": "Tray Process Watchdog",
            "cadence_human": "每 2 秒", "status": "running",
            "what_it_runs_zh": "检查 ga-daemon、presidio-worker 与 ga-gateway 存活状态；30 秒内连续崩 3 次自动回退到 .lkg.exe 稳定版。",
            "what_it_runs": "Probes supervised child services every 2s and triggers .lkg.exe rollback on 3 crashes within 30s.",
            "script_or_module": "crates/ga-tray/src/supervisor.rs",
            "live_result_zh": "由 ga-tray.exe 实时守护子进程健康。",
            "live_state": {"probe_interval_secs": 2, "rollback_threshold": "3 crashes / 30s"},
        }),
        json!({
            "kind_type": "loop", "id": "loop-tray-gpu-telemetry", "process": "ga-tray.exe",
            "title_zh": "前台全屏与显存礼让检测", "title": "Foreground GPU Telemetry",
            "cadence_human": "每 10 秒", "status": "running",
            "what_it_runs_zh": "监测前台全屏游戏或重负载应用，需要时自动让后台本地模型腾出 RTX 4090 显存。",
            "what_it_runs": "Samples foreground fullscreen activity every 10s to coordinate RTX 4090 VRAM yielding.",
            "script_or_module": "crates/ga-tray/src/supervisor.rs",
            "live_result_zh": "每 10 秒采样前台状态。",
            "live_state": {"sample_interval_secs": 10},
        }),
        json!({
            "kind_type": "loop", "id": "loop-gateway-telegram-poll", "process": "ga-gateway.exe",
            "title_zh": "Telegram 消息长轮询", "title": "Telegram Long-Poll Loop",
            "cadence_human": "持续在线", "status": "running",
            "what_it_runs_zh": "持续接收主人本人发来的 Telegram 指令、自然语言消息和一键按钮回调。",
            "what_it_runs": "Long-polls Telegram getUpdates for owner-allowlisted commands, natural chat, and inline button callbacks.",
            "script_or_module": "services/ga-gateway/internal/telegram/client.go",
            "live_result_zh": "仅放行主人 chat ID。",
            "live_state": {"mode": "long_poll"},
        }),
        json!({
            "kind_type": "loop", "id": "loop-gateway-bgfeeds", "process": "ga-gateway.exe",
            "title_zh": "只读社媒（bg-feeds）轮询", "title": "bg-feeds Read-Only Poller",
            "cadence_human": "每 30 分钟", "status": "running",
            "what_it_runs_zh": "只读拉取已登录的 X / 公众号新内容，做恶意诱导净化并写入本地观察简报。",
            "what_it_runs": "Polls bg-feeds every 30 minutes for read-only observations, purifying untrusted text and quarantining injections.",
            "script_or_module": "services/ga-gateway/cmd/ga-gateway/main.go",
            "live_result_zh": "每 30 分钟自动同步一次只读动态。",
            "live_state": {"interval_mins": 30},
        }),
        json!({
            "kind_type": "loop", "id": "loop-gateway-rss", "process": "ga-gateway.exe",
            "title_zh": "RSS 订阅只读轮询", "title": "RSS Feed Poller",
            "cadence_human": "每 15 分钟", "status": if rss_enabled { "running" } else { "standby" },
            "what_it_runs_zh": "配置 GA_FEED_URLS 后，每 15 分钟只读拉取自定义 RSS 订阅源并进入净化简报。",
            "what_it_runs": "Polls configured RSS feeds every 15 minutes when GA_FEED_URLS is set.",
            "script_or_module": "services/ga-gateway/internal/channels/feed_observer.go",
            "live_result_zh": if rss_enabled { "已配置订阅源，运行中。" } else { "待开启（未配置 GA_FEED_URLS）。" },
            "live_state": {"configured": rss_enabled, "interval_mins": 15},
        }),
        json!({
            "kind_type": "loop", "id": "loop-gateway-imap", "process": "ga-gateway.exe",
            "title_zh": "邮箱只读/草拟轮询（IMAP）", "title": "IMAP Read-Only Poller",
            "cadence_human": "按配置间隔", "status": if imap_enabled { "running" } else { "standby" },
            "what_it_runs_zh": "配置 GA_IMAP_* 后，只读拉取邮件并仅允许生成草稿，绝不向外发送。",
            "what_it_runs": "Read-only IMAP polling and draft-only handling when GA_IMAP_* is configured.",
            "script_or_module": "services/ga-gateway/internal/channels/imap_readonly.go",
            "live_result_zh": if imap_enabled { "已配置邮箱，运行中。" } else { "待开启（未配置 GA_IMAP_*）。" },
            "live_state": {"configured": imap_enabled},
        }),
    ]
}
