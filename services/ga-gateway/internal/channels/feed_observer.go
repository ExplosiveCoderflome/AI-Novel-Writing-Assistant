package channels

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type rssFeed struct {
	Channel struct {
		Title string    `xml:"title"`
		Items []rssItem `xml:"item"`
	} `xml:"channel"`
}

type rssItem struct {
	Title       string `xml:"title"`
	Link        string `xml:"link"`
	GUID        string `xml:"guid"`
	Description string `xml:"description"`
}

type atomFeed struct {
	Title   string      `xml:"title"`
	Entries []atomEntry `xml:"entry"`
}

type atomEntry struct {
	ID      string `xml:"id"`
	Title   string `xml:"title"`
	Summary string `xml:"summary"`
	Link    struct {
		Href string `xml:"href,attr"`
	} `xml:"link"`
}

type feedCursor struct {
	Seen map[string]bool `json:"seen"`
}

// LoadFeedURLsFromEnv reads comma-separated RSS/Atom feed URLs from GA_FEED_URLS.
func LoadFeedURLsFromEnv() []string {
	raw := strings.TrimSpace(os.Getenv("GA_FEED_URLS"))
	if raw == "" {
		return nil
	}
	var out []string
	for _, part := range strings.Split(raw, ",") {
		u := strings.TrimSpace(part)
		if strings.HasPrefix(u, "http://") || strings.HasPrefix(u, "https://") {
			out = append(out, u)
		}
	}
	return out
}

func hashKey(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:12])
}

func loadFeedCursor(dataDir string) feedCursor {
	cur := feedCursor{Seen: make(map[string]bool)}
	if raw, err := os.ReadFile(filepath.Join(dataDir, "feed_cursor.json")); err == nil {
		_ = json.Unmarshal(raw, &cur)
		if cur.Seen == nil {
			cur.Seen = make(map[string]bool)
		}
	}
	return cur
}

func saveFeedCursor(dataDir string, cur feedCursor) {
	if strings.TrimSpace(dataDir) == "" {
		return
	}
	_ = os.MkdirAll(dataDir, 0o700)
	if raw, err := json.MarshalIndent(cur, "", "  "); err == nil {
		_ = os.WriteFile(filepath.Join(dataDir, "feed_cursor.json"), raw, 0o600)
	}
}

// PollFeeds fetches public RSS 2.0 / Atom 1.0 feeds strictly via HTTP GET and ingests
// optional drop-in JSONL files under <dataDir>/social_inbox/*.jsonl.
func PollFeeds(dataDir string, urls []string) ([]ObservedEvent, error) {
	cur := loadFeedCursor(dataDir)
	cli := &http.Client{Timeout: 10 * time.Second}
	var added []ObservedEvent

	for _, url := range urls {
		resp, err := cli.Get(url)
		if err != nil {
			continue
		}
		body, rErr := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
		resp.Body.Close()
		if rErr != nil || resp.StatusCode >= 300 {
			continue
		}
		for _, item := range parseFeedItems(body, url) {
			key := hashKey(item.id)
			if cur.Seen[key] {
				continue
			}
			ev, oErr := ObservePayload("feed", item.source, item.title, item.summary)
			if oErr != nil {
				continue
			}
			if err := appendObservation(dataDir, ev); err == nil {
				cur.Seen[key] = true
				added = append(added, ev)
			}
		}
	}

	// Optional drop-in social_inbox/*.jsonl (e.g. from x-wechat-intel).
	inboxDir := filepath.Join(dataDir, "social_inbox")
	if entries, err := os.ReadDir(inboxDir); err == nil {
		for _, ent := range entries {
			if ent.IsDir() || !strings.HasSuffix(strings.ToLower(ent.Name()), ".jsonl") {
				continue
			}
			raw, rErr := os.ReadFile(filepath.Join(inboxDir, ent.Name()))
			if rErr != nil {
				continue
			}
			for _, line := range strings.Split(string(raw), "\n") {
				line = strings.TrimSpace(line)
				if line == "" {
					continue
				}
				var item struct {
					ID      string `json:"id"`
					Source  string `json:"source"`
					Title   string `json:"title"`
					Body    string `json:"body"`
					Channel string `json:"channel"`
				}
				if json.Unmarshal([]byte(line), &item) != nil {
					continue
				}
				key := hashKey(item.ID + "|" + item.Title)
				if cur.Seen[key] {
					continue
				}
				ch := strings.TrimSpace(item.Channel)
				if ch == "" {
					ch = "feed"
				}
				ev, oErr := ObservePayload(ch, item.Source, item.Title, item.Body)
				if oErr != nil {
					continue
				}
				if err := appendObservation(dataDir, ev); err == nil {
					cur.Seen[key] = true
					added = append(added, ev)
				}
			}
		}
	}

	saveFeedCursor(dataDir, cur)
	return added, nil
}

type parsedFeedItem struct {
	id      string
	source  string
	title   string
	summary string
}

func parseFeedItems(data []byte, fallbackSource string) []parsedFeedItem {
	var rss rssFeed
	if err := xml.Unmarshal(data, &rss); err == nil && len(rss.Channel.Items) > 0 {
		src := strings.TrimSpace(rss.Channel.Title)
		if src == "" {
			src = fallbackSource
		}
		out := make([]parsedFeedItem, 0, len(rss.Channel.Items))
		for _, it := range rss.Channel.Items {
			id := strings.TrimSpace(it.GUID)
			if id == "" {
				id = strings.TrimSpace(it.Link)
			}
			if id == "" {
				id = it.Title
			}
			out = append(out, parsedFeedItem{
				id:      id,
				source:  src,
				title:   strings.TrimSpace(it.Title),
				summary: strings.TrimSpace(it.Link + " " + it.Description),
			})
		}
		return out
	}

	var atom atomFeed
	if err := xml.Unmarshal(data, &atom); err == nil && len(atom.Entries) > 0 {
		src := strings.TrimSpace(atom.Title)
		if src == "" {
			src = fallbackSource
		}
		out := make([]parsedFeedItem, 0, len(atom.Entries))
		for _, e := range atom.Entries {
			id := strings.TrimSpace(e.ID)
			if id == "" {
				id = strings.TrimSpace(e.Link.Href)
			}
			if id == "" {
				id = e.Title
			}
			out = append(out, parsedFeedItem{
				id:      id,
				source:  src,
				title:   strings.TrimSpace(e.Title),
				summary: strings.TrimSpace(e.Link.Href + " " + e.Summary),
			})
		}
		return out
	}
	return nil
}

// TailObservations reads the last `limit` events from observations.jsonl.
func TailObservations(dataDir string, limit int) []ObservedEvent {
	if limit <= 0 {
		limit = 20
	}
	raw, err := os.ReadFile(filepath.Join(dataDir, "observations.jsonl"))
	if err != nil {
		return []ObservedEvent{}
	}
	var all []ObservedEvent
	for _, line := range strings.Split(string(raw), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		var ev ObservedEvent
		if json.Unmarshal([]byte(line), &ev) == nil {
			all = append(all, ev)
		}
	}
	if len(all) > limit {
		all = all[len(all)-limit:]
	}
	return all
}

// BuildSanitizedDigest renders a <= 450-rune summary safe for Telegram /brief.
func BuildSanitizedDigest(dataDir string, limit int) string {
	events := TailObservations(dataDir, limit)
	if len(events) == 0 {
		return "Brief: no new read-only observations recorded yet."
	}
	lines := []string{fmt.Sprintf("Brief (%d latest observations):", len(events))}
	for i := len(events) - 1; i >= 0; i-- {
		ev := events[i]
		urlSuffix := ""
		for _, bl := range strings.Split(ev.Body, "\n") {
			bl = strings.TrimSpace(bl)
			if strings.HasPrefix(bl, "URL: http") {
				urlSuffix = " " + strings.TrimPrefix(bl, "URL: ")
				break
			}
		}
		lines = append(lines, fmt.Sprintf("- [%s] %s (%s)%s", ev.Channel, ev.Subject, ev.Sender, urlSuffix))
	}
	out := strings.Join(lines, "\n")
	runes := []rune(out)
	if len(runes) > 450 {
		return string(runes[:449]) + "…"
	}
	return out
}
