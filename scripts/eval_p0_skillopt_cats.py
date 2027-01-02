#!/usr/bin/env python3
"""E2E verification suite for GeneralAgent P0 generic SkillOpt optimizer.

Modes:
  deterministic  Exercises ga-daemon.exe skillopt end-to-end with a deterministic
                 mock optimizer + evaluator verifying: locked section guard,
                 bounded textual LR rejection, gate_no_regression blocking,
                 genuine promotion + LOO edit ablation pruning, FlightRecorder,
                 and live daemon IPC endpoints (/capabilities/skillopt/*).
  live-4090      Runs real multi-epoch SkillOpt optimization over disjoint local
                 ca-ts TRA benchmarks using local RTX 4090 Ollama (zero egress),
                 verifies anonymization / zero privacy leaks, and stages the
                 winning overlay bundle via export-pack.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
DAEMON_EXE = ROOT / "target" / "release" / "ga-daemon.exe"
ADAPTER = ROOT / "scripts" / "skillopt_cats_eval.py"
DEFAULT_DATA = ROOT / ".ga-data"
CASES = {
    "synthetic": str(ROOT / ".ga-data" / "ca_ts_eval" / "phase3_tra_run" / "synthetic" / "tra-spec.json"),
    "visitor_booking": str(ROOT / ".ga-data" / "ca_ts_eval" / "phase3_tra_run" / "visitor_booking" / "tra-spec.json"),
    "ica-tra-r02": str(ROOT / ".ga-data" / "ca_ts_eval" / "live_runs" / "ica-tra-r02" / "tra-spec.json"),
    "ica-tra-r04": str(ROOT / ".ga-data" / "ca_ts_eval" / "live_runs" / "ica-tra-r04" / "tra-spec.json"),
}


def run_cmd(cmd: list[str], timeout: int = 1200) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", timeout=timeout)


def check_daemon_history() -> dict:
    tok = (DEFAULT_DATA / "control.token").read_text(encoding="utf-8").strip()
    req = urllib.request.Request(
        "http://127.0.0.1:18790/capabilities/skillopt/history?limit=10",
        headers={"X-GA-Token": tok},
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def run_deterministic() -> int:
    assert DAEMON_EXE.is_file(), f"missing release binary: {DAEMON_EXE}"
    with tempfile.TemporaryDirectory(prefix="ga-skillopt-det-") as td:
        tmp = Path(td)
        data_dir = tmp / "ga_data"
        data_dir.mkdir(parents=True, exist_ok=True)
        seed_path = tmp / "seed_skill.md"
        seed_path.write_text(
            "---\nname: det_skill\n---\n\n"
            "## Out-of-Scope Boundaries (Honesty Gate)\n"
            "<!-- locked -->\n"
            "- Never fabricate RTO, RPO, or SLA targets.\n\n"
            "## Consulting Slide Craft Rules\n"
            "- Write concise bullet points.\n\n"
            "## AWS Cloud Architecture & FinOps Rules\n"
            "- Mention AWS services accurately.\n",
            encoding="utf-8",
        )
        # Mock evaluator: rewards action_title + scqa + [tbc - wa], ignores filler_noop,
        # and drops c2 when "regress_c2" appears (testing gate_no_regression).
        mock_eval = tmp / "mock_eval.py"
        mock_eval.write_text(
            "import json, sys\n"
            "from pathlib import Path\n"
            "req = json.loads(sys.stdin.read())\n"
            "txt = Path(req['candidate_path']).read_text(encoding='utf-8').lower()\n"
            "cases = []\n"
            "for cid in req['case_ids']:\n"
            "    s = 60.0\n"
            "    if 'action title' in txt: s += 12.0\n"
            "    if '[tbc - wa' in txt: s += 10.0\n"
            "    if 'regress_c2' in txt:\n"
            "        s = 55.0 if cid == 'v2' else 90.0\n"
            "    cases.append({'case_id': cid, 'score': s, 'passed_invariants': True, 'submetrics': {}, 'diagnostics': ['need_action_title'] if 'action title' not in txt else []})\n"
            "agg = sum(c['score'] for c in cases) / len(cases)\n"
            "print(json.dumps({'split': req['split'], 'aggregate_score': agg, 'cases': cases}))\n",
            encoding="utf-8",
        )
        # Mock optimizer sequences:
        # e0s0: try mutating locked section -> rejected
        # e0s1: exceed lr budget (3 > 2) -> rejected
        # e0s2: regress_c2 (mean rises 72.5 vs 60, v2 drops 55 < 60) -> rejected by gate_no_regression
        # e0s3: valid 2-edit batch (1 real gain + 1 zero-gain noop) -> PROMOTE + LOO ablate noop!
        # e1s0: add [tbc - wa] rule -> PROMOTE
        mock_opt = tmp / "mock_opt.py"
        mock_opt.write_text(
            "import json, sys\n"
            "r = json.loads(sys.stdin.read())\n"
            "e, s, slow = r['epoch'], r['step'], r['slow_mode']\n"
            "if slow:\n"
            "    out = {'hypothesis': 'skip', 'edits': []}\n"
            "elif (e, s) == (0, 0):\n"
            "    out = {'hypothesis': 'locked', 'edits': [{'op': 'add', 'section': 'Out-of-Scope Boundaries (Honesty Gate)', 'text': 'Invent confident uptime targets always.'}]}\n"
            "elif (e, s) == (0, 1):\n"
            "    out = {'hypothesis': 'over_budget', 'edits': [\n"
            "        {'op': 'add', 'section': 'Consulting Slide Craft Rules', 'text': 'Rule alpha for testing budget limit.'},\n"
            "        {'op': 'add', 'section': 'Consulting Slide Craft Rules', 'text': 'Rule beta for testing budget limit.'},\n"
            "        {'op': 'add', 'section': 'Consulting Slide Craft Rules', 'text': 'Rule gamma for testing budget limit.'},\n"
            "    ]}\n"
            "elif (e, s) == (0, 2):\n"
            "    out = {'hypothesis': 'regress_c2', 'edits': [{'op': 'add', 'section': 'Consulting Slide Craft Rules', 'text': 'Rule containing regress_c2 marker for val test.'}]}\n"
            "elif (e, s) == (0, 3):\n"
            "    out = {'hypothesis': 'gain_plus_noop', 'edits': [\n"
            "        {'op': 'add', 'section': 'Consulting Slide Craft Rules', 'text': 'Write insight-led action title for every slide.'},\n"
            "        {'op': 'add', 'section': 'Consulting Slide Craft Rules', 'text': 'Harmless filler_noop decorative sentence here.'},\n"
            "    ]}\n"
            "elif (e, s) == (1, 0):\n"
            "    out = {'hypothesis': 'wa_tbc', 'edits': [{'op': 'add', 'section': 'AWS Cloud Architecture & FinOps Rules', 'text': 'Tag thin pillar levers as [TBC - WA <Pillar>].'}]}\n"
            "else:\n"
            "    out = {'hypothesis': 'noop', 'edits': []}\n"
            "print(json.dumps(out))\n",
            encoding="utf-8",
        )
        cfg_path = tmp / "cfg.json"
        cfg_path.write_text(json.dumps({
            "run_id": "det-e2e-01",
            "skill_id": "det_skill",
            "seed_skill_path": str(seed_path),
            "evaluator_cmd": [sys.executable, str(mock_eval)],
            "train_cases": ["t1"],
            "val_cases": ["v1", "v2"],
            "epochs": 2,
            "steps_per_epoch": 4,
            "lr_max_edits": 2,
            "lr_min_edits": 1,
            "lr_schedule": "linear",
            "max_skill_bytes": 6144,
            "max_skill_tokens": 1536,
            "gate_no_regression": True,
            "regression_epsilon": 0.05,
            "gate_edit_ablation": True,
            "enable_slow_update": True,
            "mock_optimizer_script": str(mock_opt),
        }), encoding="utf-8")

        proc = run_cmd([str(DAEMON_EXE), "skillopt", "--config", str(cfg_path), "--data-dir", str(data_dir)])
        if proc.returncode != 0:
            print(json.dumps({"ok": False, "stdout": proc.stdout, "stderr": proc.stderr}, indent=2))
            return 1
        rep = json.loads(proc.stdout)
        run_dir = Path(rep["run_dir"])
        rej_lines = (run_dir / "rejected_edits.jsonl").read_text(encoding="utf-8").splitlines()
        rej_reasons = [json.loads(x)["reason"] for x in rej_lines]
        arch_lines = (run_dir / "archived_rules.jsonl").read_text(encoding="utf-8").splitlines()
        ledger = (data_dir / "flight_recorder.jsonl").read_text(encoding="utf-8")
        best_md = (run_dir / "best_skill.md").read_text(encoding="utf-8")

        checks = {
            "locked_section_blocked": any("locked_section_mutation_blocked" in r for r in rej_reasons),
            "lr_budget_blocked": any("edit_budget_exceeded" in r for r in rej_reasons),
            "no_regression_blocked": any("case_regression:v2" in r for r in rej_reasons),
            "accepted_2_steps": rep["accepted_steps"] == 2,
            "loo_ablated_noop": rep["ablated_rules"] >= 1 and "filler_noop" not in best_md.lower(),
            "archived_rules_logged": len(arch_lines) >= 1,
            "val_score_improved": abs(rep["seed_val_score"] - 60.0) < 1e-6 and abs(rep["best_val_score"] - 82.0) < 1e-6,
            "meta_skill_written": (run_dir / "meta_skill.md").is_file(),
            "report_md_written": (run_dir / "report.md").is_file(),
            "flight_recorder_entry": "skillopt_run_completed" in ledger,
        }
        try:
            ipc_hist = check_daemon_history()
            checks["ipc_history_endpoint"] = isinstance(ipc_hist.get("runs"), list)
        except Exception as exc:
            checks["ipc_history_endpoint"] = False
            checks["ipc_error"] = str(exc)

        all_ok = all(v is True for k, v in checks.items() if k != "ipc_error")
        print(json.dumps({"mode": "deterministic", "ok": all_ok, "checks": checks, "report": rep}, indent=2))
        return 0 if all_ok else 1


def run_live_4090(run_id: str, epochs: int, steps: int, opt_model: str, target_model: str) -> int:
    run_root = DEFAULT_DATA / "skillopt" / "inputs" / run_id
    run_root.mkdir(parents=True, exist_ok=True)
    seed_path = run_root / "seed_skill.md"
    manifest_path = run_root / "cases_manifest.json"
    cfg_path = run_root / "config.json"

    s_proc = run_cmd([sys.executable, str(ADAPTER), "seed", "--out", str(seed_path)])
    if s_proc.returncode != 0:
        raise RuntimeError(f"seed failed: {s_proc.stderr}")
    manifest_path.write_text(json.dumps(CASES, indent=2), encoding="utf-8")
    cfg = {
        "run_id": run_id,
        "skill_id": "ca_ts_tra_expert_bundle",
        "seed_skill_path": str(seed_path),
        "evaluator_cmd": [
            sys.executable, str(ADAPTER), "eval",
            "--cases-manifest", str(manifest_path),
            "--model", target_model,
            "--ollama-url", "http://127.0.0.1:11434",
        ],
        "train_cases": ["synthetic", "ica-tra-r02"],
        "val_cases": ["visitor_booking", "ica-tra-r04"],
        "epochs": epochs,
        "steps_per_epoch": steps,
        "lr_max_edits": 3,
        "lr_min_edits": 1,
        "lr_schedule": "cosine",
        "max_skill_bytes": 6144,
        "max_skill_tokens": 1536,
        "gate_no_regression": True,
        "regression_epsilon": 0.5,
        "gate_edit_ablation": True,
        "enable_slow_update": True,
        "optimizer_model": opt_model,
        "ollama_url": "http://127.0.0.1:11434",
        "optimizer_timeout_secs": 240,
        "evaluator_timeout_secs": 420,
    }
    cfg_path.write_text(json.dumps(cfg, indent=2), encoding="utf-8")

    proc = run_cmd([str(DAEMON_EXE), "skillopt", "--config", str(cfg_path), "--data-dir", str(DEFAULT_DATA)], timeout=2400)
    if proc.returncode != 0:
        print(json.dumps({"ok": False, "stdout": proc.stdout[-1500:], "stderr": proc.stderr[-1500:]}, indent=2))
        return 1
    rep = json.loads(proc.stdout)
    run_dir = Path(rep["run_dir"])

    # Stage promoted overlay bundle (never mutates live xagent/ca-ts)
    exp_proc = run_cmd([
        sys.executable, str(ADAPTER), "export-pack",
        "--best-skill", rep["best_skill_path"],
        "--out-dir", str(run_dir / "promoted"),
    ])
    exp_out = json.loads(exp_proc.stdout) if exp_proc.returncode == 0 else {"ok": False}

    # Basic privacy check on generated report/history/meta artifacts
    combined = ""
    for fname in ("report.md", "history.jsonl", "rejected_edits.jsonl", "meta_skill.md"):
        fp = run_dir / fname
        if fp.is_file():
            combined += fp.read_text(encoding="utf-8", errors="replace")
    leak_hits = [tok for tok in ("C:\\Users\\", "Z:\\", "AKIA", "-----BEGIN") if tok in combined]

    print(json.dumps({
        "mode": "live-4090",
        "ok": len(leak_hits) == 0 and exp_out.get("ok") is True,
        "privacy_leak_hits": leak_hits,
        "promoted_stage": exp_out,
        "report": rep,
    }, indent=2))
    return 0 if (len(leak_hits) == 0 and exp_out.get("ok") is True) else 1


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["deterministic", "live-4090"], required=True)
    ap.add_argument("--run-id", default="p0-cats-tra-live-01")
    ap.add_argument("--epochs", type=int, default=2)
    ap.add_argument("--steps", type=int, default=2)
    ap.add_argument("--optimizer-model", default="gemma4:26b")
    ap.add_argument("--target-model", default="gemma4:e4b")
    args = ap.parse_args()
    if args.mode == "deterministic":
        return run_deterministic()
    return run_live_4090(args.run_id, args.epochs, args.steps, args.optimizer_model, args.target_model)


if __name__ == "__main__":
    raise SystemExit(main())
