import json
import re
import sys

VALID_CATEGORIES = {"action_required", "cloud_billing_alert", "newsletter", "self_noise"}
RFC2047_LEAK_RE = re.compile(r"=\?(?:utf-8|gbk|gb2312|iso-8859-1)\?[qb]\?", re.IGNORECASE)


def check(envelope):
    inp = envelope.get("input") or {}
    out = envelope.get("output") or {}
    in_items = inp.get("items") or []
    out_items = out.get("items")

    if not isinstance(out_items, list):
        return False, "output.items must be a list"
    if len(out_items) != len(in_items):
        return False, f"silent item drop detected: in={len(in_items)} out={len(out_items)}"

    for idx, row in enumerate(out_items):
        subj = str(row.get("subject") or "").strip()
        if not subj:
            return False, f"item[{idx}] empty subject"
        if RFC2047_LEAK_RE.search(subj):
            return False, f"item[{idx}] undecoded RFC 2047 header leaked: {subj}"
        cat = row.get("category")
        if cat not in VALID_CATEGORIES:
            return False, f"item[{idx}] invalid category: {cat}"

    return True, "ok"


def main():
    raw = sys.stdin.read()
    envelope = json.loads(raw) if raw.strip() else {}
    ok, msg = check(envelope)
    sys.stdout.write(json.dumps({"ok": ok, "reason": msg}, ensure_ascii=False))
    if not ok:
        sys.exit(2)


if __name__ == "__main__":
    main()
