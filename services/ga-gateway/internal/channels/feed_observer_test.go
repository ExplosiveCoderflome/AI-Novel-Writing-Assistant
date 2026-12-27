package channels

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestPollFeedsRssAtomAndDigest(t *testing.T) {
	rssXML := `<?xml version="1.0"?><rss version="2.0"><channel><title>TechRSS</title>
		<item><title>Rust 2026</title><link>https://example.com/rust</link><guid>r1</guid><description>Update</description></item>
	</channel></rss>`
	atomXML := `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>AgentAtom</title>
		<entry><id>a1</id><title>Harness Paper</title><link href="https://example.com/h"/><summary>Summary</summary></entry>
	</feed>`

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/rss" {
			_, _ = w.Write([]byte(rssXML))
			return
		}
		_, _ = w.Write([]byte(atomXML))
	}))
	defer srv.Close()

	dir := t.TempDir()
	inbox := filepath.Join(dir, "social_inbox")
	if err := os.MkdirAll(inbox, 0o700); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(inbox, "x.jsonl"), []byte(`{"id":"x1","source":"@dev","title":"X Note","body":"Read only","channel":"feed"}`+"\n"), 0o600)

	ev1, err := PollFeeds(dir, []string{srv.URL + "/rss", srv.URL + "/atom"})
	if err != nil {
		t.Fatalf("PollFeeds: %v", err)
	}
	if len(ev1) != 3 {
		t.Fatalf("expected 3 events, got %d", len(ev1))
	}
	for _, ev := range ev1 {
		if !ev.Tainted || !strings.Contains(ev.Body, "<untrusted_data>") {
			t.Fatalf("event not properly tainted: %+v", ev)
		}
	}

	ev2, err := PollFeeds(dir, []string{srv.URL + "/rss", srv.URL + "/atom"})
	if err != nil || len(ev2) != 0 {
		t.Fatalf("expected dedup to yield 0 events, got %d (err=%v)", len(ev2), err)
	}

	digest := BuildSanitizedDigest(dir, 5)
	if !strings.Contains(digest, "Rust 2026") || !strings.Contains(digest, "Harness Paper") {
		t.Fatalf("digest missing items: %s", digest)
	}
	if utf8.RuneCountInString(digest) > 450 {
		t.Fatalf("digest exceeded 450 runes")
	}
}
