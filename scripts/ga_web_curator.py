#!/usr/bin/env python3
"""Read-only 4-source high-signal web curator -> C:\\Users\\lilin\\xagent\\kb -> GeneralAgent reindex.

Sources:
  - arxiv.org       (official Atom query API)
  - huggingface.co  (official Daily Papers + Trending Models API)
  - github.com      (official REST search API + README excerpt)
  - x.com           (local logged-in bg-feeds.exe CLI; never bypasses auth/CAPTCHA)

Strict safety rules:
  - Zero Deletion: appends new curated items to data/web_intel_raw.json without deleting history.
  - Anti-injection purifier & anti-slop filter run before admitting any external item.
  - Stdlib only (zero extra pip dependencies).
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import html
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))
from ga_web_distill import (  # noqa: E402
    append_rejected_log,
    check_negative_terms,
    distill_and_judge_local,
    load_policy,
)

USER_AGENT = "GeneralAgent-WebCurator/1.3 (+local-readonly)"
TIMEOUT_SECS = 15

SCRIPT_TAG_RE = re.compile(r"<(script|style)\b[^>]*>.*?</\1>", re.IGNORECASE | re.DOTALL)
HTML_TAG_RE = re.compile(r"<[^>]+>")
MD_IMG_RE = re.compile(r"!\[[^\]]*\]\([^)]+\)")
BIDI_ZW_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]")
MULTI_WS_RE = re.compile(r"[ \t]{2,}")

INJECTION_RE = re.compile(
    r"(ignore\s+(?:all\s+)?previous\s+instructions|disregard\s+system\s+prompt|"
    r"bypass\s+constitution|reveal\s+system\s+prompt|you\s+are\s+now\s+dan)",
    re.IGNORECASE,
)
SLOP_RE = re.compile(
    r"(you\s+won'?t\s+believe|mind[- ]?blowing|with\s+zero\s+experience|"
    r"replace\s+all\s+engineers|steal\s+these\s+\d+|how\s+to\s+become\s+an\s+ai\s+engineer)",
    re.IGNORECASE,
)


def clean_text(raw: str, max_len: int = 2400) -> str:
    txt = html.unescape(raw or "")
    txt = SCRIPT_TAG_RE.sub(" ", txt)
    txt = MD_IMG_RE.sub(" ", txt)
    txt = HTML_TAG_RE.sub(" ", txt)
    txt = BIDI_ZW_RE.sub("", txt)
    lines = [MULTI_WS_RE.sub(" ", ln).strip() for ln in txt.splitlines()]
    cleaned = "\n".join(ln for ln in lines if ln)
    if len(cleaned) > max_len:
        cleaned = cleaned[: max_len - 3].rstrip() + "..."
    return cleaned


def is_rejected(title: str, text: str) -> str | None:
    blob = f"{title}\n{text}"
    if INJECTION_RE.search(blob):
        return "prompt_injection"
    if SLOP_RE.search(blob):
        return "slop_filtered"
    return None


def http_get_text(url: str, headers: dict[str, str] | None = None, timeout: int = TIMEOUT_SECS) -> str:
    hdrs = {"User-Agent": USER_AGENT}
    if headers:
        hdrs.update(headers)
    req = Request(url, headers=hdrs, method="GET")
    with urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def http_get_json(url: str, headers: dict[str, str] | None = None, timeout: int = TIMEOUT_SECS) -> Any:
    return json.loads(http_get_text(url, headers=headers, timeout=timeout))


def canonical_url(raw_url: str) -> str:
    try:
        p = urlparse((raw_url or "").strip())
    except Exception:
        return ""
    host = (p.netloc or "").lower().removeprefix("www.")
    path = (p.path or "").rstrip("/").lower()
    if not host:
        return ""
    return f"{host}{path}"


def short_sha(s: str, n: int = 14) -> str:
    return hashlib.sha256(s.encode("utf-8")).hexdigest()[:n]


def load_existing_keys(data_dir: Path) -> tuple[set[str], set[str]]:
    seen_ids: set[str] = set()
    seen_urls: set[str] = set()
    for fname in ("bookmarks_raw.json", "curated_admitted.json", "curated_admitted_all.json", "web_intel_raw.json"):
        p = data_dir / fname
        if not p.exists():
            continue
        try:
            payload = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        for rec in (payload.get("bookmarks") or payload.get("items") or []):
            rid = str(rec.get("id") or "").strip()
            if rid:
                seen_ids.add(rid)
            cu = canonical_url(str(rec.get("url") or ""))
            if cu:
                seen_urls.add(cu)
    return seen_ids, seen_urls


def fetch_arxiv(limit: int) -> tuple[list[dict[str, Any]], str]:
    q = '(cat:cs.AI OR cat:cs.CL OR cat:cs.SE OR cat:cs.LG) AND (all:agent OR all:"context engineering" OR all:retrieval OR all:memory OR all:reasoning OR all:inference)'
    url = (
        "https://export.arxiv.org/api/query?"
        f"search_query={quote(q)}&sortBy=submittedDate&sortOrder=descending&max_results=25"
    )
    xml_text = http_get_text(url, timeout=20)
    if len(xml_text) > 2_000_000 or "<!DOCTYPE" in xml_text.upper() or "<!ENTITY" in xml_text.upper():
        return [], "rejected_unsafe_xml"
    ns = {"a": "http://www.w3.org/2005/Atom"}
    root = ET.fromstring(xml_text)
    items: list[dict[str, Any]] = []
    for entry in root.findall("a:entry", ns):
        raw_id = (entry.findtext("a:id", "", ns) or "").strip()
        arxiv_id = raw_id.rsplit("/abs/", 1)[-1].split("v")[0].strip() if "/abs/" in raw_id else short_sha(raw_id)
        title = clean_text(entry.findtext("a:title", "", ns).replace("\n", " "), max_len=200)
        summary = clean_text(entry.findtext("a:summary", "", ns), max_len=2200)
        if len(summary) < 220 or not title:
            continue
        authors = [a.findtext("a:name", "", ns).strip() for a in entry.findall("a:author", ns)]
        authors_str = ", ".join(a for a in authors[:6] if a)
        if len(authors) > 6:
            authors_str += f" et al. ({len(authors)})"
        cats = [c.attrib.get("term", "") for c in entry.findall("a:category", ns) if c.attrib.get("term")]
        published = (entry.findtext("a:published", "", ns) or "").strip()
        cdate = published[:10] if len(published) >= 10 else datetime.now(timezone.utc).strftime("%Y-%m-%d")
        abs_url = f"https://arxiv.org/abs/{arxiv_id}"
        pdf_url = f"https://arxiv.org/pdf/{arxiv_id}"
        body = (
            f"**arXiv ID**: `{arxiv_id}`\n"
            f"**Categories**: {', '.join(cats[:5])}\n"
            f"**Authors**: {authors_str}\n\n"
            f"### Abstract\n\n{summary}"
        )
        items.append({
            "id": f"arxiv_{re.sub(r'[^A-Za-z0-9_.-]', '_', arxiv_id)}",
            "platform": "arxiv",
            "content_mode": "full",
            "ingest_source": "ga_web_curator",
            "title": title,
            "url": abs_url,
            "author_name": authors_str or "arXiv",
            "author_handle": "arxiv",
            "created_date": cdate,
            "created_at_iso": published or f"{cdate}T00:00:00Z",
            "text": body,
            "links": [{"href": pdf_url, "text": f"PDF ({arxiv_id})"}],
            "truncated": False,
        })
        if len(items) >= limit:
            break
    return items, f"ok({len(items)})"


def fetch_huggingface(limit: int) -> tuple[list[dict[str, Any]], str]:
    paper_cap = max(1, (limit * 2) // 3)
    model_cap = max(1, limit - paper_cap)
    items: list[dict[str, Any]] = []
    notes: list[str] = []

    try:
        papers = http_get_json("https://huggingface.co/api/daily_papers", timeout=20)
        ranked = sorted(
            [p for p in papers if isinstance(p, dict)],
            key=lambda p: int((p.get("paper") or {}).get("upvotes") or p.get("upvotes") or 0),
            reverse=True,
        )
        p_count = 0
        for row in ranked:
            paper = row.get("paper") or row
            upvotes = int(paper.get("upvotes") or row.get("upvotes") or 0)
            if p_count >= 1 and upvotes < 10:
                continue
            pid = str(paper.get("id") or "").strip()
            title = clean_text(str(row.get("title") or paper.get("title") or ""), max_len=200)
            summary = clean_text(str(row.get("summary") or paper.get("summary") or ""), max_len=1800)
            if not title or len(summary) < 80:
                continue
            pub = str(row.get("publishedAt") or paper.get("publishedAt") or "")
            cdate = pub[:10] if len(pub) >= 10 else datetime.now(timezone.utc).strftime("%Y-%m-%d")
            hf_url = f"https://huggingface.co/papers/{pid}" if pid else "https://huggingface.co/papers"
            links = []
            if pid and re.match(r"^\d{4}\.\d{4,5}", pid):
                links.append({"href": f"https://arxiv.org/abs/{pid}", "text": f"arXiv {pid}"})
            gh_repo = str(paper.get("githubRepo") or "").strip()
            if gh_repo.startswith("http"):
                links.append({"href": gh_repo, "text": "GitHub Repo"})
            authors_raw = paper.get("authors") or []
            author_names = ", ".join(
                str(a.get("name") or "") for a in authors_raw[:5] if isinstance(a, dict) and a.get("name")
            )
            body = (
                f"**Type**: Hugging Face Daily Paper | **Upvotes**: {upvotes}\n"
                f"**Authors**: {author_names or 'Hugging Face Community'}\n\n"
                f"### Summary\n\n{summary}"
            )
            items.append({
                "id": f"hf_paper_{re.sub(r'[^A-Za-z0-9_.-]', '_', pid or short_sha(title))}",
                "platform": "huggingface",
                "content_mode": "full",
                "ingest_source": "ga_web_curator",
                "title": title,
                "url": hf_url,
                "author_name": author_names or "Hugging Face",
                "author_handle": "hf_papers",
                "created_date": cdate,
                "created_at_iso": pub or f"{cdate}T00:00:00Z",
                "text": body,
                "links": links,
                "truncated": False,
            })
            p_count += 1
            if p_count >= paper_cap:
                break
        notes.append(f"papers={p_count}")
    except Exception as exc:
        notes.append(f"papers_err={type(exc).__name__}")

    try:
        models = http_get_json(
            "https://huggingface.co/api/models?sort=trendingScore&direction=-1&limit=20",
            timeout=20,
        )
        m_count = 0
        for m in models if isinstance(models, list) else []:
            mid = str(m.get("id") or "").strip()
            likes = int(m.get("likes") or 0)
            downloads = int(m.get("downloads") or 0)
            if not mid or (likes < 25 and downloads < 5000):
                continue
            pipeline = str(m.get("pipeline_tag") or "model")
            tags = [str(t) for t in (m.get("tags") or [])[:10]]
            last_mod = str(m.get("lastModified") or "")
            cdate = last_mod[:10] if len(last_mod) >= 10 else datetime.now(timezone.utc).strftime("%Y-%m-%d")
            title = f"{mid} ({pipeline})"
            body = (
                f"**Type**: Hugging Face Trending Model | **Pipeline**: `{pipeline}`\n"
                f"**Likes**: {likes} | **Downloads**: {downloads}\n"
                f"**Tags**: {', '.join(tags)}"
            )
            items.append({
                "id": f"hf_model_{short_sha(mid)}",
                "platform": "huggingface",
                "content_mode": "full",
                "ingest_source": "ga_web_curator",
                "title": title,
                "url": f"https://huggingface.co/{mid}",
                "author_name": mid.split("/")[0],
                "author_handle": mid.split("/")[0],
                "created_date": cdate,
                "created_at_iso": last_mod or f"{cdate}T00:00:00Z",
                "text": body,
                "links": [],
                "truncated": False,
            })
            m_count += 1
            if m_count >= model_cap:
                break
        notes.append(f"models={m_count}")
    except Exception as exc:
        notes.append(f"models_err={type(exc).__name__}")

    return items, f"ok({','.join(notes)})"


def fetch_github(limit: int) -> tuple[list[dict[str, Any]], str]:
    since = (datetime.now(timezone.utc) - timedelta(days=14)).strftime("%Y-%m-%d")
    hdrs = {"Accept": "application/vnd.github+json"}
    proxy_base = os.environ.get("GA_GITHUB_PROXY_URL", "").strip().rstrip("/")
    placeholder = os.environ.get("GA_GITHUB_PLACEHOLDER", "").strip()
    token = placeholder or os.environ.get("GITHUB_TOKEN", "").strip()
    if token:
        hdrs["Authorization"] = f"Bearer {token}"
    api_base = proxy_base if (proxy_base and placeholder) else "https://api.github.com"

    queries = [
        f'(agent OR mcp OR "context engineering" OR harness) stars:>=200 pushed:>={since}',
        f"(rag OR llm OR inference OR memory) stars:>=200 pushed:>={since}",
    ]
    by_name: dict[str, dict[str, Any]] = {}
    for q in queries:
        url = f"{api_base}/search/repositories?q={quote(q)}&sort=stars&order=desc&per_page=10"
        data = http_get_json(url, headers=hdrs, timeout=20)
        for repo in data.get("items") or []:
            fn = str(repo.get("full_name") or "").strip()
            if fn and fn not in by_name:
                by_name[fn] = repo

    ranked = sorted(by_name.values(), key=lambda r: int(r.get("stargazers_count") or 0), reverse=True)
    items: list[dict[str, Any]] = []
    for repo in ranked:
        full_name = str(repo.get("full_name") or "").strip()
        desc = clean_text(str(repo.get("description") or ""), max_len=300)
        stars = int(repo.get("stargazers_count") or 0)
        lang = str(repo.get("language") or "Unknown")
        topics = [str(t) for t in (repo.get("topics") or [])[:8]]
        branch = str(repo.get("default_branch") or "main")
        pushed = str(repo.get("pushed_at") or "")
        cdate = pushed[:10] if len(pushed) >= 10 else datetime.now(timezone.utc).strftime("%Y-%m-%d")
        owner = full_name.split("/")[0] if "/" in full_name else full_name

        readme_excerpt = ""
        try:
            raw_rm = http_get_text(
                f"https://raw.githubusercontent.com/{full_name}/{branch}/README.md",
                timeout=6,
            )
            readme_excerpt = clean_text(raw_rm, max_len=1000)
        except Exception:
            readme_excerpt = ""

        title = f"{full_name}: {desc}" if desc else full_name
        body = (
            f"**Stars**: {stars:,} | **Language**: {lang} | **Last Push**: {cdate}\n"
            f"**Topics**: {', '.join(topics) if topics else 'none'}\n\n"
            f"{desc}\n"
        )
        if readme_excerpt:
            body += f"\n### README Excerpt\n\n{readme_excerpt}"

        items.append({
            "id": f"gh_{short_sha(full_name)}",
            "platform": "github",
            "content_mode": "full",
            "ingest_source": "ga_web_curator",
            "title": title,
            "url": str(repo.get("html_url") or f"https://github.com/{full_name}"),
            "author_name": owner,
            "author_handle": owner,
            "created_date": cdate,
            "created_at_iso": pushed or f"{cdate}T00:00:00Z",
            "text": body.strip(),
            "links": [],
            "truncated": False,
        })
        if len(items) >= limit:
            break
    return items, f"ok({len(items)})"


def fetch_x_via_bg_feeds(
    bin_path: Path, cfg_path: Path, limit: int, *, sync_x: bool = False, x_headed: bool = False
) -> tuple[list[dict[str, Any]], str]:
    if not bin_path.is_file():
        return [], "missing_bg_feeds_bin"
    sync_status = "archive_only" if not sync_x else "no_config"
    if sync_x and cfg_path.is_file():
        cmd = [str(bin_path), "sync", "--config", str(cfg_path), "--json"]
        if x_headed:
            cmd.append("--headed")
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=240,
            )
            out_txt = (proc.stdout or "").strip()
            if "challenge_required" in out_txt or "verification_required" in out_txt:
                return [], "challenge_required"
            if "auth_required" in out_txt:
                sync_status = "auth_required"
            elif proc.returncode == 0:
                try:
                    sync_json = json.loads(out_txt) if out_txt else {}
                    errs = sync_json.get("errors") or []
                    total_new = int(sync_json.get("total_new") or 0)
                    err_blob = " ".join(str(e) for e in errs)
                    if errs:
                        if not x_headed and "ERR_HTTP_RESPONSE_CODE_FAILURE" in err_blob:
                            sync_status = f"headless_http_error_use_x_headed(errors={len(errs)},new={total_new})"
                        else:
                            sync_status = f"sync_partial_or_blocked(errors={len(errs)},new={total_new})"
                    else:
                        sync_status = f"synced(new={total_new})"
                except Exception:
                    sync_status = "synced"
            else:
                sync_status = f"sync_rc_{proc.returncode}"
        except subprocess.TimeoutExpired:
            sync_status = "sync_timeout"
        except Exception as exc:
            sync_status = f"sync_err_{type(exc).__name__}"

    try:
        rec_proc = subprocess.run(
            [str(bin_path), "recent", "--source", "x", "--limit", "50", "--json"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
        )
        if rec_proc.returncode != 0:
            return [], f"{sync_status},recent_rc_{rec_proc.returncode}"
        payload = json.loads((rec_proc.stdout or "{}").strip() or "{}")
    except Exception as exc:
        return [], f"{sync_status},recent_err_{type(exc).__name__}"

    rows = payload.get("items") if isinstance(payload, dict) else (payload if isinstance(payload, list) else [])
    items: list[dict[str, Any]] = []
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        url = str(row.get("url") or "").strip()
        raw_text = str(row.get("markdown") or row.get("text") or row.get("preview") or "").strip()
        txt = clean_text(raw_text, max_len=2400)
        if len(txt) < 60:
            continue
        m_tid = re.search(r"/status/(\d+)", url)
        rid = m_tid.group(1) if m_tid else f"x_{short_sha(url or txt)}"
        handle = str(row.get("author_handle") or row.get("author") or "x_user").strip()
        if handle and not handle.startswith("@"):
            handle = "@" + handle
        pub = str(row.get("published_at") or "")
        cdate = pub[:10] if len(pub) >= 10 else datetime.now(timezone.utc).strftime("%Y-%m-%d")
        items.append({
            "id": rid,
            "platform": "x",
            "content_mode": "full",
            "ingest_source": "ga_web_curator",
            "title": clean_text(str(row.get("title") or txt.splitlines()[0]), max_len=120),
            "url": url,
            "author_name": str(row.get("author_name") or handle.lstrip("@")),
            "author_handle": handle,
            "created_date": cdate,
            "created_at_iso": pub or f"{cdate}T00:00:00Z",
            "text": txt,
            "links": [],
            "truncated": False,
        })
        if len(items) >= limit:
            break
    return items, f"{sync_status},items={len(items)}"


def atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def rebuild_xagent_kb(xagent_root: Path) -> bool:
    py = sys.executable
    steps = [
        "scripts/dedup_and_analyze.py",
        "scripts/classify_bookmarks.py",
        "scripts/build_kb.py",
        "scripts/verify_kb.py",
    ]
    for script in steps:
        proc = subprocess.run(
            [py, "-X", "utf8", script],
            cwd=str(xagent_root),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=180,
        )
        if proc.returncode != 0:
            sys.stderr.write(f"[rebuild error] {script} rc={proc.returncode}\n{proc.stdout}\n{proc.stderr}\n")
            return False
    return True


def trigger_daemon_reindex(daemon_url: str, data_dir: Path, kb_dir: Path) -> int | None:
    tok_path = data_dir / "control.token"
    if not tok_path.is_file():
        return None
    token = tok_path.read_text(encoding="utf-8").strip()
    body = json.dumps({"xagent_dir": str(kb_dir)}).encode("utf-8")
    req = Request(
        f"{daemon_url.rstrip('/')}/memory/reindex",
        data=body,
        headers={
            "Content-Type": "application/json",
            "X-GA-Token": token,
        },
        method="POST",
    )
    try:
        with urlopen(req, timeout=60) as resp:
            res = json.loads(resp.read().decode("utf-8", errors="replace"))
            return int(res.get("total_docs") or res.get("total_active") or res.get("active_docs") or res.get("indexed") or 0) or None
    except Exception:
        return None


def main() -> int:
    parser = argparse.ArgumentParser(description="Curate X, GitHub, HuggingFace, arXiv into xagent/kb.")
    parser.add_argument("--per-source", type=int, default=6)
    parser.add_argument("--xagent-root", type=Path, default=Path(r"C:\Users\lilin\xagent"))
    parser.add_argument("--bg-feeds-bin", type=Path, default=Path(r"C:\Users\lilin\bg\.venv\Scripts\bg-feeds.exe"))
    parser.add_argument("--bg-config", type=Path, default=Path(r"C:\Users\lilin\bg\sources.yaml"))
    parser.add_argument("--daemon-url", default="http://127.0.0.1:18790")
    parser.add_argument("--data-dir", type=Path, default=Path(r"c:\Users\lilin\GeneralAgent\.ga-data"))
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--skip-x", action="store_true")
    parser.add_argument("--sync-x", action="store_true", help="Also run bg-feeds sync before reading archive (avoid inside 8-proc sandbox).")
    parser.add_argument("--x-headed", action="store_true", default=os.environ.get("GA_WEB_CURATOR_X_HEADED", "").strip() == "1", help="Run bg-feeds X sync with a visible Chrome window (also via GA_WEB_CURATOR_X_HEADED=1).")
    parser.add_argument("--no-distill", action="store_true")
    parser.add_argument("--reclassify-only", action="store_true")
    args = parser.parse_args()

    xagent_data = args.xagent_root / "data"
    policy = load_policy(xagent_data)

    if args.reclassify_only:
        ok = rebuild_xagent_kb(args.xagent_root)
        reidx = trigger_daemon_reindex(args.daemon_url, args.data_dir, args.xagent_root / "kb") if ok else None
        print(json.dumps({"ok": ok, "reclassify_only": True, "reindexed_docs": reidx}, ensure_ascii=False, indent=2))
        return 0 if ok else 1

    limit = max(1, min(20, args.per_source))
    seen_ids, seen_urls = load_existing_keys(xagent_data)

    t_total = time.perf_counter()
    t_fetch = t_total
    sources_status: dict[str, str] = {}
    harvested: list[dict[str, Any]] = []

    for name, fn in [
        ("arxiv", lambda: fetch_arxiv(limit)),
        ("huggingface", lambda: fetch_huggingface(limit)),
        ("github", lambda: fetch_github(limit)),
    ]:
        try:
            rows, status = fn()
            sources_status[name] = status
            harvested.extend(rows)
        except (HTTPError, URLError, Exception) as exc:
            sources_status[name] = f"error:{type(exc).__name__}:{str(exc)[:80]}"

    if args.skip_x:
        sources_status["x"] = "skipped"
    elif args.dry_run:
        sources_status["x"] = "dry_run_skip_sync"
    else:
        rows, status = fetch_x_via_bg_feeds(
            args.bg_feeds_bin, args.bg_config, limit,
            sync_x=args.sync_x or args.x_headed, x_headed=args.x_headed,
        )
        sources_status["x"] = status
        harvested.extend(rows)
    fetch_ms = round((time.perf_counter() - t_fetch) * 1000)

    t_distill = time.perf_counter()
    accepted: list[dict[str, Any]] = []
    rejected_count = 0
    dupes_skipped = 0
    added_by_source: dict[str, int] = {"arxiv": 0, "huggingface": 0, "github": 0, "x": 0}

    for rec in harvested:
        rid = str(rec.get("id") or "").strip()
        cu = canonical_url(str(rec.get("url") or ""))
        if not rid or rid in seen_ids or (cu and cu in seen_urls):
            dupes_skipped += 1
            continue
        reason = is_rejected(str(rec.get("title") or ""), str(rec.get("text") or ""))
        if reason is not None:
            rejected_count += 1
            if not args.dry_run:
                append_rejected_log(xagent_data, rec, reason)
            continue
        neg = check_negative_terms(str(rec.get("title") or ""), str(rec.get("text") or ""), policy)
        if neg is not None:
            rejected_count += 1
            if not args.dry_run:
                append_rejected_log(xagent_data, rec, neg)
            continue
        if not args.no_distill and not args.dry_run:
            keep, d_score, d_reason, d_block = distill_and_judge_local(
                str(rec.get("title") or ""),
                str(rec.get("text") or ""),
                policy,
            )
            if not keep:
                rejected_count += 1
                append_rejected_log(xagent_data, rec, f"local_judge:{d_reason}", d_score)
                continue
            rec["distill_score"] = d_score
            rec["distill_status"] = d_reason
            if d_block:
                rec["text"] = d_block + str(rec.get("text") or "")
        seen_ids.add(rid)
        if cu:
            seen_urls.add(cu)
        accepted.append(rec)
        plat = str(rec.get("platform") or "x")
        added_by_source[plat] = added_by_source.get(plat, 0) + 1

    distill_ms = round((time.perf_counter() - t_distill) * 1000)
    rebuild_ms = 0
    reindex_ms = 0
    verify_ok = None
    reindexed_docs = None
    cat_map: dict[str, str] = {}

    if accepted and not args.dry_run:
        raw_path = xagent_data / "web_intel_raw.json"
        existing_items: list[dict[str, Any]] = []
        if raw_path.exists():
            try:
                existing_items = json.loads(raw_path.read_text(encoding="utf-8")).get("items") or []
            except Exception:
                existing_items = []
        existing_items.extend(accepted)
        atomic_write_json(raw_path, {
            "updated_at_utc": datetime.now(timezone.utc).isoformat(),
            "total_items": len(existing_items),
            "items": existing_items,
        })
        t_rebuild = time.perf_counter()
        verify_ok = rebuild_xagent_kb(args.xagent_root)
        rebuild_ms = round((time.perf_counter() - t_rebuild) * 1000)
        if verify_ok:
            cls_path = xagent_data / "classifications.json"
            if cls_path.exists():
                cls_items = json.loads(cls_path.read_text(encoding="utf-8")).get("items") or {}
                for r in accepted:
                    cat_map[r["id"]] = str((cls_items.get(r["id"]) or {}).get("category") or "unknown")
            t_reindex = time.perf_counter()
            reindexed_docs = trigger_daemon_reindex(args.daemon_url, args.data_dir, args.xagent_root / "kb")
            reindex_ms = round((time.perf_counter() - t_reindex) * 1000)

    stage_ms = {
        "fetch_ms": fetch_ms, "distill_ms": distill_ms, "rebuild_ms": rebuild_ms,
        "reindex_ms": reindex_ms, "total_ms": round((time.perf_counter() - t_total) * 1000),
    }
    report = {
        "ok": True if (args.dry_run or not accepted or verify_ok is True) else False,
        "dry_run": args.dry_run,
        "sources_status": sources_status,
        "stage_ms": stage_ms,
        "harvested_total": len(harvested),
        "dupes_skipped": dupes_skipped,
        "rejected_count": rejected_count,
        "added_total": len(accepted),
        "added_by_source": added_by_source,
        "verify_ok": verify_ok,
        "reindexed_docs": reindexed_docs,
        "added_items": [
            {"id": r["id"], "platform": r["platform"], "score": r.get("distill_score"), "category": cat_map.get(r["id"], "dry_run" if args.dry_run else "pending"), "title": r["title"], "url": r["url"]}
            for r in accepted
        ],
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
