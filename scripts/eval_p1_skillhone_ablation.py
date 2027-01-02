#!/usr/bin/env python3
"""E2E verification suite for P1: SkillHone <-> SkillOpt Rejected-Edit Buffer
and ga_core::rsi::AblationPruner rule-level LOO pruning (CLI + HTTP IPC).
"""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
DAEMON_EXE = ROOT / "target" / "release" / "ga-daemon.exe"
DEFAULT_DATA = ROOT / ".ga-data"


def run_cmd(cmd: list[str], timeout: int = 120) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", timeout=timeout)


def post_json(path: str, payload: dict) -> dict:
    tok = (DEFAULT_DATA / "control.token").read_text(encoding="utf-8").strip()
    req = urllib.request.Request(
        f"http://127.0.0.1:18790{path}",
        data=json.dumps(payload).encode("utf-8"),
        headers={"X-GA-Token": tok, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main() -> int:
    assert DAEMON_EXE.is_file(), f"missing {DAEMON_EXE}"
    with tempfile.TemporaryDirectory(prefix="ga-p1-skillhone-") as td:
        tmp = Path(td)
        data_dir = tmp / "ga_data"
        data_dir.mkdir(parents=True, exist_ok=True)
        seen_log = tmp / "seen_prior.jsonl"

        seed_path = tmp / "seed.md"
        seed_path.write_text(
            "---\nname: p1_skill\n---\n\n"
            "## Out-of-Scope Boundaries (Honesty Gate)\n"
            "<!-- locked -->\n"
            "- Never fabricate RTO, RPO, or SLA targets.\n\n"
            "## Core Rules\n"
            "- Always require explicit action_title takeaways on every slide.\n"
            "- Always tag unconfirmed cloud controls with [TBC - WA <Pillar>].\n"
            "- Decorative fluff_one sentence adding zero scoring signal.\n"
            "- Decorative fluff_two sentence adding zero scoring signal.\n",
            encoding="utf-8",
        )

        # Evaluator scores essential rules + penalizes bad_rule.
        eval_py = tmp / "eval.py"
        eval_py.write_text(
            "import json, sys\n"
            "from pathlib import Path\n"
            "req = json.loads(sys.stdin.read())\n"
            "txt = Path(req['candidate_path']).read_text(encoding='utf-8').lower()\n"
            "cases = []\n"
            "for cid in req['case_ids']:\n"
            "    s = 50.0\n"
            "    if 'action_title' in txt: s += 20.0\n"
            "    if '[tbc - wa' in txt: s += 15.0\n"
            "    if 'bad_overbroad' in txt: s -= 25.0\n"
            "    cases.append({'case_id': cid, 'score': s, 'passed_invariants': 'never fabricate' in txt, 'submetrics': {}, 'diagnostics': []})\n"
            "agg = sum(c['score'] for c in cases) / len(cases)\n"
            "print(json.dumps({'split': req['split'], 'aggregate_score': agg, 'cases': cases}))\n",
            encoding="utf-8",
        )

        # Optimizer records prior_skillhone_rejections on every call.
        opt_py = tmp / "opt.py"
        opt_py.write_text(
            "import json, sys\n"
            f"log = r'{seen_log}'\n"
            "r = json.loads(sys.stdin.read())\n"
            "with open(log, 'a', encoding='utf-8') as f:\n"
            "    f.write(json.dumps({'prior_count': len(r.get('prior_skillhone_rejections') or []), 'slow': r['slow_mode']}) + '\\n')\n"
            "if r['slow_mode']:\n"
            "    out = {'hypothesis': 'skip', 'edits': []}\n"
            "else:\n"
            "    out = {'hypothesis': 'bad', 'edits': [{'op': 'add', 'section': 'Core Rules', 'text': 'Apply bad_overbroad blanket restriction everywhere.'}]}\n"
            "print(json.dumps(out))\n",
            encoding="utf-8",
        )

        # Run 1: produces a rejected edit + SKILLOPT_NO_PROMOTION in SkillHone
        cfg1 = tmp / "run1.json"
        cfg1.write_text(json.dumps({
            "run_id": "p1-run-1",
            "skill_id": "p1_skill",
            "seed_skill_path": str(seed_path),
            "evaluator_cmd": [sys.executable, str(eval_py)],
            "train_cases": ["c1"],
            "val_cases": ["v1"],
            "epochs": 1,
            "steps_per_epoch": 1,
            "lr_max_edits": 1,
            "lr_min_edits": 1,
            "enable_slow_update": False,
            "mock_optimizer_script": str(opt_py),
        }), encoding="utf-8")
        p1 = run_cmd([str(DAEMON_EXE), "skillopt", "--config", str(cfg1), "--data-dir", str(data_dir)])
        assert p1.returncode == 0, f"run1 failed: {p1.stderr}"

        # Run 2: MUST see prior_skillhone_rejections >= 2 (from decision_history + run1 rejected_edits.jsonl)
        seen_log.unlink(missing_ok=True)
        cfg2 = tmp / "run2.json"
        cfg2.write_text(json.dumps({
            "run_id": "p1-run-2",
            "skill_id": "p1_skill",
            "seed_skill_path": str(seed_path),
            "evaluator_cmd": [sys.executable, str(eval_py)],
            "train_cases": ["c1"],
            "val_cases": ["v1"],
            "epochs": 1,
            "steps_per_epoch": 1,
            "lr_max_edits": 1,
            "lr_min_edits": 1,
            "enable_slow_update": False,
            "mock_optimizer_script": str(opt_py),
        }), encoding="utf-8")
        p2 = run_cmd([str(DAEMON_EXE), "skillopt", "--config", str(cfg2), "--data-dir", str(data_dir)])
        assert p2.returncode == 0, f"run2 failed: {p2.stderr}"
        seen_rows = [json.loads(x) for x in seen_log.read_text(encoding="utf-8").splitlines()]
        cross_run_seen = max(r["prior_count"] for r in seen_rows)

        # Ablation CLI test
        abl_cfg = tmp / "abl.json"
        abl_cfg.write_text(json.dumps({
            "run_id": "p1-abl-cli",
            "skill_id": "p1_skill",
            "skill_path": str(seed_path),
            "evaluator_cmd": [sys.executable, str(eval_py)],
            "val_cases": ["v1", "v2"],
            "gate_no_regression": True,
            "regression_epsilon": 0.05,
        }), encoding="utf-8")
        pa = run_cmd([str(DAEMON_EXE), "skillopt-ablate", "--config", str(abl_cfg), "--data-dir", str(data_dir)])
        assert pa.returncode == 0, f"ablate cli failed: {pa.stderr}"
        rep_a = json.loads(pa.stdout)
        pruned_txt = Path(rep_a["pruned_skill_path"]).read_text(encoding="utf-8")

        hist_txt = (data_dir / "capabilities" / "decision_history.jsonl").read_text(encoding="utf-8")
        arch_txt = (Path(rep_a["run_dir"]) / "archived_rules.jsonl").read_text(encoding="utf-8")
        ledger_txt = (data_dir / "flight_recorder.jsonl").read_text(encoding="utf-8")

        # Live IPC smoke check on running daemon using temp skill path
        ipc_rep = post_json("/capabilities/skillopt/ablate", {
            "run_id": "p1-abl-ipc-smoke",
            "skill_id": "p1_ipc_smoke",
            "skill_path": str(seed_path),
            "evaluator_cmd": [sys.executable, str(eval_py)],
            "val_cases": ["v1"],
        })

        checks = {
            "cross_run_skillhone_buffer_injected": cross_run_seen >= 2,
            "ablation_archived_both_fluff_rules": rep_a["rules_archived"] == 2,
            "ablation_saved_bytes": rep_a["bytes_saved"] > 80,
            "ablation_kept_essential_and_locked": (
                "action_title" in pruned_txt
                and "[TBC - WA <Pillar>]" in pruned_txt
                and "Never fabricate RTO" in pruned_txt
                and "fluff_one" not in pruned_txt
                and "fluff_two" not in pruned_txt
            ),
            "ablation_zero_score_regression": rep_a["final_score"] >= rep_a["base_score"],
            "skillhone_history_has_skillopt_and_ablation": (
                "SKILLOPT_NO_PROMOTION" in hist_txt and "ARCHIVED_LOO_ABLATION" in hist_txt
            ),
            "archived_rules_jsonl_populated": "fluff_one" in arch_txt and "fluff_two" in arch_txt,
            "flight_recorder_has_ablation_event": "skillopt_ablation_completed" in ledger_txt,
            "ipc_ablate_endpoint_ok": ipc_rep.get("rules_archived") == 2,
        }
        all_ok = all(checks.values())
        print(json.dumps({"ok": all_ok, "cross_run_seen": cross_run_seen, "checks": checks, "ablation_report": rep_a}, indent=2))
        return 0 if all_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
