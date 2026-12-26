"""Unit & latency tests for local presidio-worker."""
from __future__ import annotations

from fastapi.testclient import TestClient

from worker import EXEMPT_KEYS, app


def main() -> int:
    with TestClient(app) as client:
        h = client.get("/health")
        assert h.status_code == 200, h.text
        hdata = h.json()
        assert hdata["ok"] is True
        assert hdata["vram_gb"] == 0
        assert "ontology_id" in EXEMPT_KEYS
        assert "kb_id" in EXEMPT_KEYS

        sample = (
            "Ask Alice Chen (alice.chen@acmecorp.example, 13812345678, server 10.24.8.19, "
            "key sk-test1234567890abcdef123456) to design a Rust SQLite RFC 822 architecture "
            "for ProjectPhoenix referencing sha256:0123456789abcdef."
        )
        # Warm call
        r = client.post(
            "/analyze",
            json={"text": sample, "custom_terms": ["ProjectPhoenix", "AcmeCorp"]},
        )
        assert r.status_code == 200, r.text
        data = r.json()
        texts = {e["text"] for e in data["entities"]}
        types = {e["entity_type"] for e in data["entities"]}
        assert "alice.chen@acmecorp.example" in texts, texts
        assert "13812345678" in texts, texts
        assert "10.24.8.19" in texts, texts
        assert "sk-test1234567890abcdef123456" in texts, texts
        assert "ProjectPhoenix" in texts, texts
        assert "PERSON" in types or "Alice Chen" in texts, data["entities"]

        # Verify 5c8e750 preserved tokens and public tech terms are NOT redacted.
        assert "sha256:0123456789abcdef" in data["exempt_preserved"], data["exempt_preserved"]
        assert "Rust" not in texts, texts
        assert "SQLite" not in texts, texts
        assert "RFC 822" not in texts, texts

        # Second steady-state latency measurement
        r2 = client.post("/analyze", json={"text": "Contact Bob at 10.0.0.5 using Python."})
        assert r2.status_code == 200
        lat = r2.json()["latency_ms"]
        print(
            f"PASS: presidio-worker tests green (entities={len(data['entities'])}, "
            f"exempt={len(data['exempt_preserved'])}, steady_latency_ms={lat})"
        )
        assert lat < 150.0, f"steady latency too high: {lat} ms"
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
