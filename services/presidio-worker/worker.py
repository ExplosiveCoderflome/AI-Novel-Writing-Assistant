"""Local CPU-only Presidio NER microservice (0 GB VRAM) for Lane B privacy relay.

Fail-Closed: if presidio_analyzer or spaCy en_core_web_sm fails to initialize,
/health returns 503 and /analyze returns 503 instead of silently passing raw text.

Inherits OntologyAgent 5c8e750 structural exempt keys and technical allowlist.
"""
from __future__ import annotations

import argparse
import logging
import re
import threading
import time
from typing import Any

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
import uvicorn

_PRESIDIO_ENTITIES: tuple[str, ...] = (
    "PERSON",
    "EMAIL_ADDRESS",
    "PHONE_NUMBER",
    "CREDIT_CARD",
    "IBAN_CODE",
    "IP_ADDRESS",
    "NRP",
    "LOCATION",
)

# Inherited from Z:\OntologyAgent 5c8e750 (adapters/ui_gateway/privacy.py).
EXEMPT_KEYS: frozenset[str] = frozenset({
    "id", "doc_id", "chunk_id", "object_id", "entity_id", "platform_id", "platform",
    "release_id", "package_id", "family_id", "session_id", "round_id", "link_id",
    "from_id", "to_id", "source", "target", "event_id", "change_event_id", "review_id",
    "finding_id", "prior_id", "studio_url", "url", "rpc_url", "config_url", "type",
    "entity_type", "status", "deep_status", "state", "rule_source", "kind", "layer",
    "lifecycle_layer", "ui_bucket", "bucket", "role", "archetype", "environment",
    "direction", "file_type", "parser_engine", "mode", "color", "theme", "locator",
    "effective_date", "created_at", "updated_at", "mtime", "timestamp", "jsonrpc",
    "method", "ontology_id", "default_ontology_id", "schema_ref", "kb_id",
    "default_kb_id", "transport", "trust_tier", "retrieval_mode",
})

EXEMPT_LIST_KEYS: frozenset[str] = frozenset({
    "chunk_ids", "source_chunk_ids", "describes", "object_ids", "doc_ids",
    "structured_ids", "tool_names", "all_lan_ips", "views", "kb_ids",
    "authorized_kb_ids", "ontology_ids",
})

PUBLIC_TECH_ALLOWLIST: frozenset[str] = frozenset({
    "rust", "python", "go", "sqlite", "ollama", "presidio", "github", "windows",
    "powershell", "docker", "json", "http", "api", "rfc 822", "mcp", "hmac",
    "sha-256", "kv-cache", "brier", "fade", "generalagent", "ontologyagent",
    "telegram", "wal", "fts5", "ner", "dlp", "ocr",
})

_PRESERVE_TOKEN_RE = re.compile(r"\b(?:sha256:[a-fA-F0-9]{16,64}|onto::[^\s\"'<>]+)\b")

_DETERMINISTIC_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("API_KEY_OPENAI", re.compile(r"\bsk-[A-Za-z0-9_\-]{16,}\b")),
    ("API_KEY_GITHUB", re.compile(r"\b(?:ghp|gho)_[A-Za-z0-9]{16,}\b")),
    ("API_KEY_AWS", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("API_KEY_GOOGLE", re.compile(r"\bAIza[0-9A-Za-z_\-]{20,}\b")),
    ("API_KEY_SLACK", re.compile(r"\bxox[bp]-[0-9A-Za-z\-]{16,}\b")),
    ("API_KEY_GITLAB", re.compile(r"\bglpat-[A-Za-z0-9_\-]{14,}\b")),
    ("API_KEY_NPM", re.compile(r"\bnpm_[A-Za-z0-9]{14,}\b")),
    ("JWT_TOKEN", re.compile(r"\beyJ[A-Za-z0-9_\-]{8,}\.eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\b")),
    ("BEARER_TOKEN", re.compile(r"(?i)(?<=Bearer\s)[A-Za-z0-9_\-.=+/]{10,}")),
    ("DB_CONN_URL", re.compile(r"(?i)\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?)://[^\s\"'<>@]+@[^\s\"'<>]+")),
    ("PEM_PRIVATE_KEY", re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----")),
    ("EMAIL_ADDRESS", re.compile(r"\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b")),
    ("IPV4_ADDRESS", re.compile(r"\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:/\d{1,2})?\b")),
    ("CN_MOBILE", re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")),
    ("CN_ID_CARD", re.compile(r"(?<!\d)\d{17}[\dXx](?!\d)")),
    ("WIN_USER_PATH", re.compile(r"[A-Za-z]:\\Users\\[A-Za-z0-9._\-\\]+")),
    ("UNC_PATH", re.compile(r"\\\\[A-Za-z0-9._\-]+\\[A-Za-z0-9._\-\\]+")),
)

_LOCK = threading.Lock()
_ANALYZER: Any = None
_INIT_ERROR: str | None = None


def _get_analyzer() -> Any:
    global _ANALYZER, _INIT_ERROR
    if _ANALYZER is not None:
        return _ANALYZER
    with _LOCK:
        if _ANALYZER is not None:
            return _ANALYZER
        try:
            from presidio_analyzer import AnalyzerEngine
            from presidio_analyzer.nlp_engine import NlpEngineProvider

            nlp_config = {
                "nlp_engine_name": "spacy",
                "models": [{"lang_code": "en", "model_name": "en_core_web_sm"}],
            }
            nlp_engine = NlpEngineProvider(nlp_configuration=nlp_config).create_engine()
            _ANALYZER = AnalyzerEngine(nlp_engine=nlp_engine, supported_languages=["en"])
            _INIT_ERROR = None
            return _ANALYZER
        except Exception as exc:
            _INIT_ERROR = f"Presidio initialization failed (Fail-Closed): {exc}"
            raise RuntimeError(_INIT_ERROR) from exc


def _overlaps_any(start: int, end: int, spans: list[tuple[int, int]]) -> bool:
    for s, e in spans:
        if start < e and end > s:
            return True
    return False


def _is_exempt(text_slice: str) -> bool:
    clean = text_slice.strip().lower().rstrip(".,;:!?")
    if clean in PUBLIC_TECH_ALLOWLIST:
        return True
    if _PRESERVE_TOKEN_RE.fullmatch(text_slice.strip()):
        return True
    return False


class AnalyzeRequest(BaseModel):
    text: str
    custom_terms: list[str] = Field(default_factory=list)
    language: str = "en"


class EntitySpan(BaseModel):
    start: int
    end: int
    entity_type: str
    score: float
    text: str


class AnalyzeResponse(BaseModel):
    entities: list[EntitySpan]
    exempt_preserved: list[str]
    latency_ms: float


app = FastAPI(title="GeneralAgent presidio-worker", version="0.1.0")


@app.on_event("startup")
def _warmup() -> None:
    try:
        engine = _get_analyzer()
        # Warm spaCy pipeline so steady-state latency stays low.
        engine.analyze(text="warmup check", entities=["PERSON"], language="en")
    except Exception as exc:
        # Leave _INIT_ERROR set so /health and /analyze fail closed with HTTP 503.
        logging.getLogger("presidio_worker").warning("presidio warmup failed (Fail-Closed): %s", exc)


@app.get("/health")
def health() -> dict[str, Any]:
    try:
        _get_analyzer()
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {
        "ok": True,
        "engine": "presidio+spacy:en_core_web_sm",
        "vram_gb": 0,
        "exempt_keys_count": len(EXEMPT_KEYS),
        "exempt_list_keys_count": len(EXEMPT_LIST_KEYS),
    }


@app.post("/analyze", response_model=AnalyzeResponse)
def analyze(req: AnalyzeRequest) -> AnalyzeResponse:
    t0 = time.perf_counter()
    try:
        analyzer = _get_analyzer()
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    text = req.text
    preserve_spans: list[tuple[int, int]] = []
    exempt_preserved: list[str] = []
    for m in _PRESERVE_TOKEN_RE.finditer(text):
        preserve_spans.append((m.start(), m.end()))
        exempt_preserved.append(m.group(0))

    raw_entities: list[EntitySpan] = []
    seen_spans: set[tuple[int, int, str]] = set()

    def add_span(start: int, end: int, entity_type: str, score: float) -> None:
        if start >= end or start < 0 or end > len(text):
            return
        if _overlaps_any(start, end, preserve_spans):
            return
        snippet = text[start:end]
        if _is_exempt(snippet):
            if snippet not in exempt_preserved:
                exempt_preserved.append(snippet)
            return
        key = (start, end, entity_type)
        if key not in seen_spans:
            seen_spans.add(key)
            raw_entities.append(
                EntitySpan(
                    start=start,
                    end=end,
                    entity_type=entity_type,
                    score=round(float(score), 4),
                    text=snippet,
                )
            )

    # 1. Presidio NER (CPU-only).
    for res in analyzer.analyze(
        text=text,
        entities=list(_PRESIDIO_ENTITIES),
        language=req.language,
    ):
        if res.score >= 0.35:
            add_span(res.start, res.end, res.entity_type, res.score)

    # 2. Deterministic secret & regional PII recognizers.
    for entity_type, pattern in _DETERMINISTIC_PATTERNS:
        for m in pattern.finditer(text):
            add_span(m.start(), m.end(), entity_type, 1.0)

    # 3. Caller-supplied custom confidential terms (case-insensitive).
    for term in req.custom_terms:
        clean = term.strip()
        if len(clean) < 2:
            continue
        pat = re.compile(re.escape(clean), re.IGNORECASE)
        for m in pat.finditer(text):
            add_span(m.start(), m.end(), "CUSTOM_TERM", 1.0)

    raw_entities.sort(key=lambda e: (e.start, -(e.end - e.start)))
    latency_ms = round((time.perf_counter() - t0) * 1000.0, 3)
    return AnalyzeResponse(
        entities=raw_entities,
        exempt_preserved=exempt_preserved,
        latency_ms=latency_ms,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="GeneralAgent presidio-worker")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18791)
    args = parser.parse_args()
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
