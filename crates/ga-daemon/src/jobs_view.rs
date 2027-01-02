//! Unified view of scheduled autonomy jobs (`autonomy_targets` + `job_runs`)
//! and continuous background periodic loops across `ga-daemon`, `ga-tray`, and `ga-gateway`.

use crate::backup::list_recent_manifests;
use crate::ipc::ControlState;
use crate::jobs_loops::build_background_loops;
use chrono::{DateTime, Utc};
use ga_core::durable::{AutonomyTarget, DurableStore, JobRunRecord};
use ga_core::ledger::FlightRecorder;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use uuid::Uuid;

const MAX_RESULT_JSON_BYTES: usize = 16_384;

pub struct KindDescriptor {
    pub title_zh: &'static str,
    pub title: &'static str,
    pub what_it_runs_zh: &'static str,
    pub what_it_runs: &'static str,
    pub script_or_module: String,
}

pub fn describe_target_kind(kind: &str, cfg: &Value) -> KindDescriptor {
    let script_from_cfg = |default: &str| {
        cfg.get("script")
            .and_then(|v| v.as_str())
            .unwrap_or(default)
            .to_string()
    };
    match kind {
        "machine_b_health" => KindDescriptor {
            title_zh: "B 机（ca-ts）心跳探活",
            title: "Machine B Health Probe",
            what_it_runs_zh: "检查远程共享目录 Z:\\ca-ts\\.runner 的心跳状态，确认 B 机执行节点是否在线，并写入性能卡片。",
            what_it_runs: "Pings Z:\\ca-ts\\.runner via ga_ca_ts_bridge.py to verify remote Machine B availability and logs a BenchCard.",
            script_or_module: cfg
                .get("bridge")
                .and_then(|v| v.as_str())
                .unwrap_or("scripts/ga_ca_ts_bridge.py")
                .to_string(),
        },
        "ca_ts_evolve" => KindDescriptor {
            title_zh: "ca-ts 远程自主进化",
            title: "ca-ts Evolution Cycle",
            what_it_runs_zh: "受每日 24 次额度保护，通过共享队列向远程 B 机派发 ca-ts 检查/测试任务并记录进化进展。",
            what_it_runs: "Dispatches decoupled ca-ts test/evolution cycles to Machine B under the 24/day quota circuit breaker.",
            script_or_module: "crates/ga-daemon/src/autonomy_evolve.rs".into(),
        },
        "seed_evolve" => KindDescriptor {
            title_zh: "GeneralAgent 自我进化探测",
            title: "Self-Evolution Probe",
            what_it_runs_zh: "受每日 24 次额度保护，在隔离环境尝试低风险改进提案并用只读评估套件验证是否有净提升。",
            what_it_runs: "Runs a bounded self-improvement probe inside an isolated workspace under quota and regression gates.",
            script_or_module: "crates/ga-daemon/src/autonomy_evolve.rs".into(),
        },
        "cold_backup" => KindDescriptor {
            title_zh: "Google Drive 加密冷备份",
            title: "Encrypted Cold Backup",
            what_it_runs_zh: "把记忆库、知识索引、控制库与黑匣子日志打包并用 zstd 压缩 + AES-256-GCM 加密上传到 Google Drive（严格排除密钥和敏感词表）。",
            what_it_runs: "Packages, zstd-compresses, and AES-256-GCM encrypts non-secret data files into a .gabak archive on Google Drive.",
            script_or_module: "crates/ga-daemon/src/backup.rs".into(),
        },
        "memory_maintenance" => KindDescriptor {
            title_zh: "记忆库整理与知识索引同步",
            title: "Nightly Memory Maintenance",
            what_it_runs_zh: "衰减过期热点记录、合并重复经验条目、归档超过 30 天的本地脱敏映射表，并增量同步 xagent/kb 笔记进 FTS5 搜索索引。",
            what_it_runs: "Decays stale hot items, consolidates duplicate lessons, archives old vault maps, and incrementally indexes xagent/kb.",
            script_or_module: "crates/ga-daemon/src/autonomy.rs + memory".into(),
        },
        "daily_brief" => KindDescriptor {
            title_zh: "每日重点早报与邮件自动起草",
            title: "Daily Morning Briefing & Safe Auto-Draft",
            what_it_runs_zh: "分诊紧急/账单邮件并安全预起草回复（绝不发送），精选 xagent 最新 Top 5 高分知识，汇总安全与待审状态，推送 Telegram 摘要卡并附上带链接的完整 Markdown 早报。",
            what_it_runs: "Triages urgent/billing emails (safe draft-only replies, never sent), selects Top 5 xagent intel highlights, summarizes security/gates/brain status, and delivers Telegram card + full .md archive.",
            script_or_module: "crates/ga-daemon/src/morning_brief.rs".into(),
        },
        "web_kb_curator" => KindDescriptor {
            title_zh: "4 源每日自动读书与提炼",
            title: "4-Source Web KB Curator",
            what_it_runs_zh: "在隔离沙盒中从 arXiv、Hugging Face、GitHub 与 x.com 拉取新内容，用本地 RTX 4090 模型总结分类后写入 xagent/kb 并推送带赞/踩按钮的精选卡。",
            what_it_runs: "Fetches fresh items from arXiv, Hugging Face, GitHub, and x.com inside a hardened Job Object, distills locally on RTX 4090, and writes notes to xagent/kb.",
            script_or_module: script_from_cfg("scripts/ga_web_curator.py"),
        },
        "knowledge_rsi" => KindDescriptor {
            title_zh: "每周知识库复盘进化",
            title: "Weekly Knowledge-RSI",
            what_it_runs_zh: "结合你在 Telegram 点的 👍/👎 反馈，分析各来源信噪比并生成每周知识主题综合报告，反哺下周精选策略。",
            what_it_runs: "Aggregates owner feedback signals to update source weights and synthesize a weekly Knowledge-RSI report.",
            script_or_module: script_from_cfg("scripts/ga_knowledge_rsi.py"),
        },
        "supply_chain_guard" => KindDescriptor {
            title_zh: "开源依赖与插件供应链体检",
            title: "Supply-Chain Guard",
            what_it_runs_zh: "在隔离沙盒中扫描 Rust Cargo.lock、Go go.mod、Python 环境及全部 Skills/MCP，对照 OSV.dev 漏洞库区分恶意投毒包（MAL-*）与普通 CVE，并保存基线。",
            what_it_runs: "Audits Rust, Go, Python dependencies and Skills/MCP against live OSV.dev inside a hardened Job Object, separating MAL-* malware from CVEs.",
            script_or_module: script_from_cfg("scripts/ga_supply_chain_guard.py"),
        },
        "security_rsi" => KindDescriptor {
            title_zh: "每周安全规则与黑名单自动进化",
            title: "Weekly Security-RSI",
            what_it_runs_zh: "拉取公开 C2 黑名单 IP（Feodo + Emerging Threats），先跑 20/20 原子红队自测确认零误伤后热加载进内存防火墙，并生成本周安全周报。",
            what_it_runs: "Refreshes public hostile C2 IP feeds, gates promotion with the 20/20 atomic red-team suite, hot-reloads Sentinel/Proxy IOCs, and emits a weekly digest.",
            script_or_module: script_from_cfg("scripts/ga_security_rsi.py"),
        },
        "brain_sync" => KindDescriptor {
            title_zh: "跨机大脑（my-agent-brain）同步与提炼",
            title: "my-agent-brain Sync & Distill",
            what_it_runs_zh: "调用 my-agent-brain 的 brain.py sync，跨 3 台机器做 P2P 同步、会话增量提炼 Skills/规则并检测冲突，有新提案或节点告警时推到 Telegram 一键审批。",
            what_it_runs: "Runs my-agent-brain `brain.py sync` for P2P sync, incremental cross-agent session distillation, and conflict detection, surfacing new proposals and peer alerts to Telegram.",
            script_or_module: "scripts/ga_brain_bridge.py sync".into(),
        },
        "brain_dream" => KindDescriptor {
            title_zh: "跨机大脑每日 Dream 整合复盘",
            title: "my-agent-brain Daily Dream",
            what_it_runs_zh: "调用 brain.py dream 执行每日整合巩固，把分散的规则与技能经验压缩沉淀到 genes/causal_state。",
            what_it_runs: "Runs my-agent-brain `brain.py dream` for daily AutoDream consolidation across genes and skills.",
            script_or_module: "scripts/ga_brain_bridge.py dream".into(),
        },
        "z_cache_sync" => KindDescriptor {
            title_zh: "Z 盘项目与工具本机缓存同步",
            title: "Z-Drive Local Cache Sync",
            what_it_runs_zh: "检测到 Windows 笔记本共享盘 Z:\\ 在线时（离线 2 秒快速跳过），非破坏增量同步全部仓库与 QA 工具到 <cache_root> 和 <home>\\qa（绝不删除旧文件）。",
            what_it_runs: "Non-destructively syncs all Z:\\ repos and QA tooling to <cache_root> and <home>\\qa when online (<2s offline skip; zero deletion).",
            script_or_module: script_from_cfg("scripts/sync_z_cache.ps1"),
        },
        "ecosystem_rsi_sync" => KindDescriptor {
            title_zh: "8 仓联邦 RSI 反馈观测与交接契约体检",
            title: "Ecosystem RSI Git-Diff Feedback & Handoff Audit",
            what_it_runs_zh: "自动对比本机同步账本与笔记本回流 Git 历史（提取你的修改 diff 成 HeuristicCard、回滚喂入 SkillHone），并只读体检 6 条跨仓交接边契约。",
            what_it_runs: "Observes laptop Git-diff feedback (exact accept / human edits -> HeuristicCard / revert -> SkillHone), collects optional legacy decisions, and audits all 6 cross-repo handoff contracts read-only.",
            script_or_module: "crates/ga-daemon/src/ecosystem_sync.rs + ecosystem_rsi.rs".into(),
        },
        "ecosystem_weekly_ablation" => KindDescriptor {
            title_zh: "全生态周级 AblationPruner 规则大扫除",
            title: "Weekly Ecosystem AblationPruner Sweep",
            what_it_runs_zh: "只读扫描重复被拒/回滚的技能与超预算规则（超过 85% 体积），输出零删除软归档建议到 rsi_ablation_recommendations.jsonl。",
            what_it_runs: "Read-only weekly scan of repeated rejections/reverts and >85%-budget rule files, emitting Zero-Deletion ArchiveCandidate recommendations.",
            script_or_module: "crates/ga-daemon/src/ecosystem_governance.rs".into(),
        },
        "recipe_mission" => KindDescriptor {
            title_zh: "定时任务配方",
            title: "Scheduled Recipe Mission",
            what_it_runs_zh: "按设定周期自动启动已保存的任务配方（避开免打扰时段），完成后把通过脱敏检查的产物文件自动发到 Telegram。",
            what_it_runs: "Runs a saved mission recipe on schedule outside quiet hours and auto-delivers DLP-cleared artifacts to owner.",
            script_or_module: format!("recipe:{}", script_from_cfg("unknown")),
        },
        other => KindDescriptor {
            title_zh: "自定义定时任务",
            title: "Custom Scheduled Job",
            what_it_runs_zh: "通过 API 注册的自定义周期任务，详细参数见配置项。",
            what_it_runs: "Custom scheduled autonomy target registered via API.",
            script_or_module: other.to_string(),
        },
    }
}

pub fn format_cadence_zh(secs: i64) -> String {
    if secs <= 0 {
        return "单次/未设定".into();
    }
    if secs % 604_800 == 0 {
        let w = secs / 604_800;
        return if w == 1 { "每周".into() } else { format!("每 {w} 周") };
    }
    if secs % 86_400 == 0 {
        let d = secs / 86_400;
        return if d == 1 { "每天".into() } else { format!("每 {d} 天") };
    }
    if secs % 3_600 == 0 {
        return format!("每 {} 小时", secs / 3_600);
    }
    if secs % 60 == 0 {
        return format!("每 {} 分钟", secs / 60);
    }
    format!("每 {secs} 秒")
}

pub fn summarize_job_outcome(kind: &str, status: &str, outcome: &Value) -> String {
    if status == "quiet_hours_deferred" {
        return "夜间免打扰时段，已顺延到白天运行。".into();
    }
    if status == "quota_paused" {
        let used = outcome.get("used").and_then(|v| v.as_u64()).unwrap_or(24);
        return format!("今日进化次数已达上限（{used}/24），自动刹车暂停。");
    }
    if let Some(err) = outcome.get("error").and_then(|v| v.as_str()) {
        return format!("执行出错：{err}");
    }
    match kind {
        "cold_backup" => {
            if outcome.get("dry_run").and_then(|v| v.as_bool()).unwrap_or(false) {
                return "演练检查完成，未实际写入备份。".into();
            }
            let files = outcome.get("file_count").and_then(|v| v.as_u64()).unwrap_or(0);
            let bytes = outcome.get("encrypted_bytes").and_then(|v| v.as_u64()).unwrap_or(0);
            format!("已加密备份 {files} 个文件，体积 {bytes} 字节（密钥已排除）。")
        }
        "machine_b_health" => {
            let live = outcome.get("live").and_then(|v| v.as_bool()).unwrap_or(false);
            if live {
                "B 机在线，心跳正常。".into()
            } else {
                let reason = outcome.get("reason").and_then(|v| v.as_str()).unwrap_or("offline");
                format!("B 机当前离线（{reason}）。")
            }
        }
        "memory_maintenance" => {
            let decayed = outcome.get("decayed_issues").and_then(|v| v.as_u64()).unwrap_or(0);
            let cons = outcome.get("consolidated_lessons").and_then(|v| v.as_u64()).unwrap_or(0);
            let vaults = outcome.get("compacted_vault_maps").and_then(|v| v.as_u64()).unwrap_or(0);
            let brain_idx = outcome
                .get("brain_kb_sync")
                .and_then(|b| b.get("indexed_this_run"))
                .and_then(|v| v.as_u64());
            if let Some(bi) = brain_idx {
                format!("衰减 {decayed} 个，合并经验 {cons} 条，归档旧映射表 {vaults} 个，新增索引大脑规则/技能 {bi} 篇。")
            } else {
                format!("衰减过期项 {decayed} 个，合并重复经验 {cons} 条，归档旧映射表 {vaults} 个。")
            }
        }
        "daily_brief" => {
            let sent = outcome.get("sent").and_then(|v| v.as_bool()).unwrap_or(false);
            if sent {
                "已生成并推送今日简报到 Telegram。".into()
            } else {
                "已生成简报（演练或网关离线未推送）。".into()
            }
        }
        "web_kb_curator" => {
            let added = outcome.get("added_total").and_then(|v| v.as_u64()).unwrap_or(0);
            let by = outcome.get("added_by_source");
            let ax = by.and_then(|b| b.get("arxiv")).and_then(|v| v.as_u64()).unwrap_or(0);
            let hf = by.and_then(|b| b.get("huggingface")).and_then(|v| v.as_u64()).unwrap_or(0);
            let gh = by.and_then(|b| b.get("github")).and_then(|v| v.as_u64()).unwrap_or(0);
            let x = by.and_then(|b| b.get("x")).and_then(|v| v.as_u64()).unwrap_or(0);
            format!("新增知识 {added} 条（arXiv={ax}, HF={hf}, GitHub={gh}, X={x}）。")
        }
        "supply_chain_guard" => {
            let pkgs = outcome.get("packages_audited").and_then(|v| v.as_u64()).unwrap_or(0);
            let mal = outcome.get("malicious_count").and_then(|v| v.as_u64()).unwrap_or(0);
            let cve = outcome.get("cve_count").and_then(|v| v.as_u64()).unwrap_or(0);
            let skills = outcome.get("skills_audited").and_then(|v| v.as_u64()).unwrap_or(0);
            format!("审计依赖包 {pkgs} 个、Skills/MCP {skills} 个：恶意包 {mal}，CVE {cve}。")
        }
        "security_rsi" => {
            let ips = outcome.get("known_bad_ips_total").or_else(|| outcome.get("ioc_ips_loaded")).and_then(|v| v.as_u64()).unwrap_or(0);
            let ok = outcome.get("ok").and_then(|v| v.as_bool()).unwrap_or(status == "ok");
            if ips > 0 {
                format!("安全规则进化完成（ok={ok}），当前加载恶意 IP {ips} 条。")
            } else {
                format!("安全规则进化完成（状态：{status}）。")
            }
        }
        "knowledge_rsi" => {
            let ok = outcome.get("ok").and_then(|v| v.as_bool()).unwrap_or(status == "ok");
            format!("知识库周度复盘完成（状态：{}）。", if ok { "正常" } else { status })
        }
        "brain_sync" => {
            let ver = outcome.get("manifest_version").and_then(|v| v.as_u64()).unwrap_or(0);
            let pend = outcome.get("pending_proposals").and_then(|v| v.as_u64()).unwrap_or(0);
            let alerts = outcome.get("peer_alerts").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
            format!("大脑同步完成（v{ver}）：待审提案 {pend} 条，节点提醒 {alerts} 条。")
        }
        "brain_dream" => {
            let ver = outcome.get("manifest_version").and_then(|v| v.as_u64()).unwrap_or(0);
            let pend = outcome.get("pending_proposals").and_then(|v| v.as_u64()).unwrap_or(0);
            format!("大脑每日 Dream 整合完成（v{ver}），待审提案 {pend} 条。")
        }
        "z_cache_sync" => {
            if !outcome.get("z_online").and_then(|v| v.as_bool()).unwrap_or(true) {
                "Z 盘当前离线，已快速跳过（继续使用本机缓存）。".into()
            } else {
                let synced = outcome.get("repos_synced").and_then(|v| v.as_u64()).unwrap_or(0);
                let failed = outcome.get("repos_failed").and_then(|v| v.as_u64()).unwrap_or(0);
                let qa_m5 = outcome.get("qa_m5_ready").and_then(|v| v.as_bool()).unwrap_or(false);
                format!("已同步 Z 盘目录 {synced} 个（失败 {failed}），本机 QA M5={qa_m5}。")
            }
        }
        "ecosystem_rsi_sync" => {
            let obs = outcome.get("sync_outcomes_observed").and_then(|v| v.as_u64()).unwrap_or(0);
            let ing = outcome.get("decisions_ingested").and_then(|v| v.as_u64()).unwrap_or(0);
            let pass = outcome.get("edges_passed").and_then(|v| v.as_u64()).unwrap_or(0);
            let fail = outcome.get("edges_failed").and_then(|v| v.as_u64()).unwrap_or(0);
            let deg = outcome.get("edges_degraded").and_then(|v| v.as_u64()).unwrap_or(0);
            let clust = outcome.get("open_heuristic_clusters").and_then(|v| v.as_u64()).unwrap_or(0);
            format!("观测同步反馈 {obs} 条，回收旧回执 {ing} 条；交接边 通过={pass} 失败={fail} 降级={deg}；待处理启发聚类 {clust}。")
        }
        "ecosystem_weekly_ablation" => {
            let ev = outcome.get("assets_evaluated").and_then(|v| v.as_u64()).unwrap_or(0);
            let ac = outcome.get("archive_candidates").and_then(|v| v.as_u64()).unwrap_or(0);
            format!("周级消融扫描完成：评估 {ev} 项资产，建议软归档 {ac} 项（零删除）。")
        }
        _ => format!("执行完成（状态：{status}）。"),
    }
}

pub fn cap_result_json(outcome: &Value) -> String {
    let raw = serde_json::to_string(outcome).unwrap_or_else(|_| "{}".into());
    if raw.len() <= MAX_RESULT_JSON_BYTES {
        return raw;
    }
    let preview: String = raw.chars().take(2000).collect();
    json!({
        "truncated": true,
        "original_bytes": raw.len(),
        "preview": preview,
    })
    .to_string()
}

#[allow(clippy::too_many_arguments)]
pub fn record_run_outcome(
    state: &ControlState,
    target_id: &str,
    kind: &str,
    trigger_source: &str,
    started_at: String,
    duration_ms: i64,
    status: &str,
    outcome: &Value,
) {
    let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) else {
        return;
    };
    let rec = JobRunRecord {
        id: format!("run-{}", &Uuid::new_v4().simple().to_string()[..12]),
        target_id: target_id.to_string(),
        kind: kind.to_string(),
        trigger_source: trigger_source.to_string(),
        started_at,
        finished_at: Utc::now().to_rfc3339(),
        duration_ms: duration_ms.max(0),
        status: status.to_string(),
        summary: summarize_job_outcome(kind, status, outcome),
        result_json: cap_result_json(outcome),
    };
    let _ = store.record_job_run(&rec);
}

fn unix_to_rfc3339(ts: i64) -> Option<String> {
    if ts <= 0 {
        return None;
    }
    DateTime::<Utc>::from_timestamp(ts, 0).map(|dt| dt.to_rfc3339())
}

fn parse_result_json_value(raw: &str) -> Value {
    serde_json::from_str::<Value>(raw).unwrap_or_else(|_| json!({"raw": raw}))
}

fn run_record_to_json(r: JobRunRecord) -> Value {
    json!({
        "id": r.id,
        "target_id": r.target_id,
        "kind": r.kind,
        "trigger_source": r.trigger_source,
        "started_at": r.started_at,
        "finished_at": r.finished_at,
        "duration_ms": r.duration_ms,
        "status": r.status,
        "summary": r.summary,
        "result": parse_result_json_value(&r.result_json),
    })
}

fn read_json_file(path: &Path) -> Option<Value> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
}

/// Supplement missing pre-v1.5.7 `job_runs` history from existing persisted artifacts or Flight Recorder.
fn fallback_runs_for_target(
    state: &ControlState,
    target_id: &str,
    kind: &str,
    needed: usize,
) -> Vec<Value> {
    let mut out = Vec::new();
    if needed == 0 {
        return out;
    }
    match kind {
        "supply_chain_guard" => {
            if let Some(sc) = read_json_file(&state.data_dir.join("supply_chain_latest.json")) {
                let ts = sc
                    .get("scanned_at_utc")
                    .or_else(|| sc.get("generated_at_utc"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let summary = summarize_job_outcome(kind, "ok", &sc);
                out.push(json!({
                    "id": "hist-supply-chain-latest",
                    "target_id": target_id,
                    "kind": kind,
                    "trigger_source": "history_fallback",
                    "started_at": ts,
                    "finished_at": ts,
                    "duration_ms": 0,
                    "status": "ok",
                    "summary": summary,
                    "result": sc,
                }));
            }
        }
        "security_rsi" => {
            if let Some(rsi) = read_json_file(&state.data_dir.join("security_rsi_latest.json")) {
                let ts = rsi
                    .get("generated_at_utc")
                    .or_else(|| rsi.get("ts_utc"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let summary = summarize_job_outcome(kind, "ok", &rsi);
                out.push(json!({
                    "id": "hist-security-rsi-latest",
                    "target_id": target_id,
                    "kind": kind,
                    "trigger_source": "history_fallback",
                    "started_at": ts,
                    "finished_at": ts,
                    "duration_ms": 0,
                    "status": "ok",
                    "summary": summary,
                    "result": rsi,
                }));
            }
        }
        "cold_backup" => {
            let dest = state.autonomy_cfg.backup_dest.clone();
            if dest.is_dir() {
                for m in list_recent_manifests(&dest, needed) {
                    let mv = serde_json::to_value(&m).unwrap_or_else(|_| json!({}));
                    out.push(json!({
                        "id": format!("hist-backup-{}", m.created_at_utc),
                        "target_id": target_id,
                        "kind": kind,
                        "trigger_source": "history_fallback",
                        "started_at": m.created_at_utc,
                        "finished_at": m.created_at_utc,
                        "duration_ms": 0,
                        "status": "backup_ok",
                        "summary": summarize_job_outcome(kind, "backup_ok", &mv),
                        "result": mv,
                    }));
                }
            }
        }
        _ => {}
    }

    if out.len() < needed {
        if let Ok(entries) = FlightRecorder::tail(&state.ledger_path, 200) {
            for e in entries.into_iter().rev() {
                if out.len() >= needed {
                    break;
                }
                if e.correlation_id == target_id {
                    out.push(json!({
                        "id": format!("hist-ledger-{}", e.seq),
                        "target_id": target_id,
                        "kind": kind,
                        "trigger_source": "history_fallback",
                        "started_at": e.timestamp_utc,
                        "finished_at": e.timestamp_utc,
                        "duration_ms": 0,
                        "status": e.event_type,
                        "summary": summarize_job_outcome(kind, &e.event_type, &e.payload),
                        "result": e.payload,
                    }));
                }
            }
        }
    }
    out.truncate(needed);
    out
}

fn collect_runs(
    state: &Arc<ControlState>,
    target_id: &str,
    kind: &str,
    limit: usize,
) -> Vec<Value> {
    let mut runs: Vec<Value> = DurableStore::open(&state.data_dir.join("control.sqlite"))
        .ok()
        .and_then(|s| s.list_job_runs(Some(target_id), limit).ok())
        .map(|list| list.into_iter().map(run_record_to_json).collect())
        .unwrap_or_default();
    if runs.len() < limit {
        let extra = fallback_runs_for_target(state, target_id, kind, limit - runs.len());
        runs.extend(extra);
    }
    runs
}

fn scheduled_target_to_json(state: &Arc<ControlState>, t: &AutonomyTarget, now: i64) -> Value {
    let cfg: Value = serde_json::from_str(&t.config_json).unwrap_or_else(|_| json!({}));
    let desc = describe_target_kind(&t.kind, &cfg);
    let next_in = if !t.enabled || t.paused_by_gate_id.is_some() {
        Value::Null
    } else if t.last_run_unix == 0 {
        json!(0)
    } else {
        json!((t.last_run_unix + t.cadence_secs - now).max(0))
    };
    let latest_run = collect_runs(state, &t.id, &t.kind, 1).into_iter().next();
    let total_runs = DurableStore::open(&state.data_dir.join("control.sqlite"))
        .ok()
        .and_then(|s| s.count_job_runs(&t.id).ok())
        .unwrap_or(0);
    json!({
        "kind_type": "scheduled",
        "id": t.id,
        "kind": t.kind,
        "title_zh": desc.title_zh,
        "title": desc.title,
        "what_it_runs_zh": desc.what_it_runs_zh,
        "what_it_runs": desc.what_it_runs,
        "script_or_module": desc.script_or_module,
        "enabled": t.enabled,
        "cadence_secs": t.cadence_secs,
        "cadence_human": format_cadence_zh(t.cadence_secs),
        "last_run_unix": t.last_run_unix,
        "last_run_utc": unix_to_rfc3339(t.last_run_unix),
        "next_run_in_secs": next_in,
        "last_status": t.last_status,
        "paused_by_gate_id": t.paused_by_gate_id,
        "recorded_runs_count": total_runs,
        "latest_run": latest_run,
    })
}

fn value_matches_query(v: &Value, q_lower: &str) -> bool {
    if q_lower.is_empty() {
        return true;
    }
    for key in ["id", "kind", "process", "title_zh", "title", "what_it_runs_zh", "what_it_runs", "cadence_human", "last_status", "status", "live_result_zh"] {
        if v.get(key)
            .and_then(|x| x.as_str())
            .is_some_and(|s| s.to_lowercase().contains(q_lower))
        {
            return true;
        }
    }
    false
}

fn query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(url_decode(v));
            }
        }
    }
    None
}

fn url_decode(s: &str) -> String {
    let mut out = Vec::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                    if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                        out.push(val);
                        i += 3;
                        continue;
                    }
                }
                out.push(bytes[i]);
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn build_jobs_overview(state: &Arc<ControlState>, query: &str) -> Value {
    let now = Utc::now().timestamp();
    let q_lower = query_param(query, "q").unwrap_or_default().trim().to_lowercase();
    let targets = DurableStore::open(&state.data_dir.join("control.sqlite"))
        .ok()
        .and_then(|s| s.list_autonomy_targets().ok())
        .unwrap_or_default();
    let include_archived = query_param(query, "include_archived")
        .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"));
    let archived_jobs_count = targets.iter().filter(|t| !t.enabled).count();
    let scheduled_jobs: Vec<Value> = targets
        .iter()
        .filter(|t| include_archived || t.enabled)
        .map(|t| scheduled_target_to_json(state, t, now))
        .filter(|v| value_matches_query(v, &q_lower))
        .collect();
    let background_loops: Vec<Value> = build_background_loops(state)
        .into_iter()
        .filter(|v| value_matches_query(v, &q_lower))
        .collect();

    json!({
        "updated_at": Utc::now().to_rfc3339(),
        "scheduler_paused": state.autonomy.paused.load(Ordering::SeqCst),
        "scheduler_halted": state.halted.load(Ordering::SeqCst),
        "cycles_completed": state.autonomy.cycles_completed.load(Ordering::SeqCst),
        "scheduled_count": scheduled_jobs.len(),
        "archived_jobs_count": archived_jobs_count,
        "loops_count": background_loops.len(),
        "scheduled_jobs": scheduled_jobs,
        "background_loops": background_loops,
    })
}

pub fn build_job_detail(state: &Arc<ControlState>, id: &str, limit: usize) -> Option<Value> {
    let now = Utc::now().timestamp();
    let cap = limit.clamp(1, 30);
    if let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) {
        if let Ok(targets) = store.list_autonomy_targets() {
            if let Some(t) = targets.into_iter().find(|x| x.id == id) {
                let mut detail = scheduled_target_to_json(state, &t, now);
                let cfg: Value = serde_json::from_str(&t.config_json).unwrap_or_else(|_| json!({}));
                let runs = collect_runs(state, &t.id, &t.kind, cap);
                if let Some(obj) = detail.as_object_mut() {
                    obj.insert("config".into(), cfg);
                    obj.insert("runs".into(), json!(runs));
                }
                return Some(detail);
            }
        }
    }
    build_background_loops(state)
        .into_iter()
        .find(|l| l.get("id").and_then(|v| v.as_str()) == Some(id))
        .map(|mut l| {
            if let Some(obj) = l.as_object_mut() {
                obj.insert("config".into(), json!({}));
                obj.insert("runs".into(), json!([]));
            }
            l
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn summarizes_formats_and_builds_overview_and_detail() {
        assert_eq!(format_cadence_zh(1800), "每 30 分钟");
        assert_eq!(format_cadence_zh(86400), "每天");
        assert_eq!(format_cadence_zh(604800), "每周");
        let s = summarize_job_outcome(
            "cold_backup",
            "backup_ok",
            &json!({"file_count": 6, "encrypted_bytes": 19994}),
        );
        assert!(s.contains("6") && s.contains("19994"));

        let dir = std::env::temp_dir().join(format!("ga-jobs-view-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let db = dir.join("control.sqlite");
        let _ = std::fs::remove_file(&db);
        let state = Arc::new(ControlState::new(Path::new("."), &dir));
        let store = DurableStore::open(&db).unwrap();
        store
            .upsert_autonomy_target("daily-cold-backup", "cold_backup", "{}", true, 86_400)
            .unwrap();
        store
            .upsert_autonomy_target("ca-ts-machine-b", "machine_b_health", "{}", false, 1800)
            .unwrap();
        record_run_outcome(
            &state,
            "daily-cold-backup",
            "cold_backup",
            "manual",
            Utc::now().to_rfc3339(),
            42,
            "backup_ok",
            &json!({"file_count": 6, "encrypted_bytes": 1234}),
        );

        let ov_all = build_jobs_overview(&state, "");
        assert_eq!(ov_all["scheduled_count"].as_u64(), Some(1));
        assert_eq!(ov_all["archived_jobs_count"].as_u64(), Some(1));
        let ov_with_arch = build_jobs_overview(&state, "include_archived=1");
        assert_eq!(ov_with_arch["scheduled_count"].as_u64(), Some(2));
        let ov = build_jobs_overview(&state, "q=%E5%A4%87%E4%BB%BD");
        assert_eq!(ov["scheduled_count"].as_u64(), Some(1));
        let det = build_job_detail(&state, "daily-cold-backup", 5).expect("detail");
        let runs = det["runs"].as_array().unwrap();
        assert!(!runs.is_empty());
        assert_eq!(runs[0]["trigger_source"].as_str(), Some("manual"));
        assert!(det["what_it_runs_zh"].as_str().unwrap().contains("AES-256-GCM"));
        let loop_det = build_job_detail(&state, "loop-aegis-clipboard", 5).expect("loop detail");
        assert_eq!(loop_det["kind_type"].as_str(), Some("loop"));
        let _ = std::fs::remove_dir_all(&PathBuf::from(&dir));
    }
}
