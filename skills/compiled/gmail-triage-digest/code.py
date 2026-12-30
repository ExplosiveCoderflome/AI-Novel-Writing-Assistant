import json
import sys
from email.header import decode_header, make_header


def decode_rfc2047(value):
    text = str(value or "").strip()
    if "=?" not in text:
        return text
    try:
        decoded = str(make_header(decode_header(text))).strip()
        return decoded if decoded else text
    except Exception:
        return text


def classify_item(item):
    sender = str(item.get("sender") or "").strip()
    raw_subj = str(item.get("subject") or "").strip()
    subject = decode_rfc2047(raw_subj)
    snippet = decode_rfc2047(item.get("snippet") or "")
    self_addr = str(item.get("self_addr") or "").strip().lower()

    s_lc = sender.lower()
    sub_lc = subject.lower()
    snip_lc = snippet.lower()
    combined = f"{sub_lc} {snip_lc}"

    if self_addr and self_addr in s_lc and ("hermes agent" in sub_lc or "draft connectivity test" in sub_lc):
        cat, urgent = "self_noise", False
    elif any(k in combined for k in ("pricing update", "billing", "invoice", "usage limits", "payment", "quota", "api key")):
        cat, urgent = "cloud_billing_alert", True
    elif any(k in combined for k in ("important updates", "action required", "verify", "security alert", "purchase verification", "deadline")):
        cat, urgent = "action_required", True
    else:
        cat, urgent = "newsletter", False

    return {
        "sender": sender,
        "subject": subject,
        "category": cat,
        "urgent": urgent,
    }


def main():
    raw = sys.stdin.read()
    payload = json.loads(raw) if raw.strip() else {}
    items = payload.get("items") or []
    out_items = [classify_item(it) for it in items]
    counts = {}
    for row in out_items:
        c = row["category"]
        counts[c] = counts.get(c, 0) + 1
    sys.stdout.write(json.dumps({"items": out_items, "counts": counts, "total": len(out_items)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
