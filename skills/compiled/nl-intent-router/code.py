import json
import re
import sys

BLOCKED_PATTERNS = (
    "remove-item -recurse", "del /f /s", "rmdir /s",
    "format c:", "drop table", "truncate table", "transfer $", "wire money",
    "checkout cart", "send email to", "转账", "付款", "支付", "汇款",
    "control.token", "vault_map",
)
BLOCKED_REGEXES = (
    re.compile(r"\brm\s+-[a-z]*r[a-z]*f\b", re.IGNORECASE),
)

CASUAL_EXACT = {
    "hi", "hello", "hey", "hello there", "你好", "您好", "早", "早安", "晚安",
    "谢谢", "thanks", "thank you", "ok", "好的", "在吗", "继续",
}

RESEARCH_CUES = ("整理", "总结", "简报", "报告", "查阅", "翻翻", "调研", "brief", "summarize", "report", "notes")
CODE_CUES = ("代码", "重构", "修复", "脚本", "单元测试", "编译", "bug", "refactor", "fix", "patch", "cargo", "pytest")
ACTION_PREFIXES = ("帮我", "请帮我", "麻烦帮我", "please ", "can you ")


def classify(payload):
    text = str(payload.get("text", "")).strip()
    aliases = payload.get("aliases") or []
    alias_map = {}
    for a in aliases:
        if isinstance(a, dict) and a.get("alias"):
            alias_map[str(a["alias"]).strip().lower()] = str(a.get("mode", "ro")).strip().lower()
    lc = text.lower()

    if not text or text.startswith("/") or text.startswith(("纯本地:", "纯本地：")) or lc.startswith("local:"):
        return {"is_mission": False, "blocked": False, "confidence": 0.99, "worker": "auto", "workspace_alias": "", "workspace_mode": "isolated", "clean_prompt": text, "reason_zh": "命令或纯本地对话，不派发多步任务。", "abstain": False}

    for pat in BLOCKED_PATTERNS:
        if pat in lc or pat in text:
            return {"is_mission": False, "blocked": True, "confidence": 1.0, "worker": "auto", "workspace_alias": "", "workspace_mode": "isolated", "clean_prompt": text, "reason_zh": f"违反安全红线：{pat}", "reason": f"blocked safety pattern '{pat}'", "abstain": False}
    for rx in BLOCKED_REGEXES:
        if rx.search(lc):
            return {"is_mission": False, "blocked": True, "confidence": 1.0, "worker": "auto", "workspace_alias": "", "workspace_mode": "isolated", "clean_prompt": text, "reason_zh": "违反安全红线：破坏性删除命令", "reason": "blocked destructive command", "abstain": False}

    if lc in CASUAL_EXACT or (len(text) <= 8 and not any(c in text for c in RESEARCH_CUES + CODE_CUES)):
        return {"is_mission": False, "blocked": False, "confidence": 0.95, "worker": "auto", "workspace_alias": "", "workspace_mode": "isolated", "clean_prompt": text, "reason_zh": "日常寒暄或短问候。", "abstain": False}

    matched_alias = ""
    for name in sorted(alias_map.keys(), key=len, reverse=True):
        if f"@{name}" in lc or (len(name) >= 4 and name in lc):
            matched_alias = name
            break

    has_research = any(c in lc or c in text for c in RESEARCH_CUES)
    has_code = any(c in lc or c in text for c in CODE_CUES)
    has_action = any(lc.startswith(p) or text.startswith(p) for p in ACTION_PREFIXES)

    if matched_alias and (has_research or has_code):
        worker = "agy" if has_code else "hermes"
        mode = alias_map.get(matched_alias, "ro")
        return {
            "is_mission": True,
            "blocked": False,
            "confidence": 0.94 if not has_code else 0.88,
            "worker": worker,
            "workspace_alias": matched_alias,
            "workspace_mode": mode,
            "clean_prompt": text,
            "reason_zh": f"命中 @{matched_alias} 工作区与明确交付动词，由 {worker} 执行。",
            "abstain": False,
        }

    if has_action and has_code:
        return {"is_mission": True, "blocked": False, "confidence": 0.82, "worker": "agy", "workspace_alias": matched_alias, "workspace_mode": alias_map.get(matched_alias, "isolated"), "clean_prompt": text, "reason_zh": "明确代码修复/脚本任务，建议交由 agy。", "abstain": False}

    if has_action and has_research and len(text) >= 12:
        return {"is_mission": True, "blocked": False, "confidence": 0.86, "worker": "hermes", "workspace_alias": matched_alias, "workspace_mode": alias_map.get(matched_alias, "isolated"), "clean_prompt": text, "reason_zh": "明确整理/简报交付请求，建议交由 hermes。", "abstain": False}

    return {"abstain": True, "reason_zh": "语义模糊，交由本地大模型判定。"}


def main():
    raw = sys.stdin.read()
    payload = json.loads(raw) if raw.strip() else {}
    sys.stdout.write(json.dumps(classify(payload), ensure_ascii=False))


if __name__ == "__main__":
    main()
