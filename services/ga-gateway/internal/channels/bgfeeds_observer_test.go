package channels

import (
	"strings"
	"testing"
)

func TestParseBgFeedsRecentJSONDedupAndTaint(t *testing.T) {
	sample := []byte(`{
		"status": "ok",
		"items": [
			{
				"source": "x",
				"external_id": "20",
				"url": "https://x.com/jack/status/20",
				"author_handle": "jack",
				"title": "just setting up my twttr",
				"preview": "just setting up my twttr"
			},
			{
				"source": "wechat",
				"external_id": "wx-1",
				"url": "https://mp.weixin.qq.com/s/abc",
				"author_name": "AgentLab",
				"title": "Harness Engineering",
				"preview": "Summary"
			}
		]
	}`)

	dir := t.TempDir()
	ev1, status, err := ParseBgFeedsRecentJSON(dir, sample)
	if err != nil || status != "ok" || len(ev1) != 2 {
		t.Fatalf("expected 2 events ok, got len=%d status=%s err=%v", len(ev1), status, err)
	}
	if ev1[0].Channel != "x" || !ev1[0].Tainted || !strings.Contains(ev1[0].Body, "https://x.com/jack/status/20") {
		t.Fatalf("unexpected x event: %+v", ev1[0])
	}
	if ev1[1].Channel != "wechat" || !strings.Contains(ev1[1].Body, "https://mp.weixin.qq.com/s/abc") {
		t.Fatalf("unexpected wechat event: %+v", ev1[1])
	}

	ev2, _, err := ParseBgFeedsRecentJSON(dir, sample)
	if err != nil || len(ev2) != 0 {
		t.Fatalf("expected dedup to return 0, got %d (err=%v)", len(ev2), err)
	}

	digest := BuildSanitizedDigest(dir, 5)
	if !strings.Contains(digest, "https://x.com/jack/status/20") {
		t.Fatalf("expected digest to preserve source URL: %s", digest)
	}
}
