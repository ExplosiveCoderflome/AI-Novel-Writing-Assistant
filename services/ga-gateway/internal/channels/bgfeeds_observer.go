package channels

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const defaultBgFeedsBin = `C:\Users\lilin\bg\.venv\Scripts\bg-feeds.exe`

// BgFeedsHealth reports local read-only Web X & WeChat Official Account readiness.
type BgFeedsHealth struct {
	Available        bool   `json:"available"`
	BinPath          string `json:"bin_path,omitempty"`
	XLoggedIn        bool   `json:"x_logged_in"`
	WeChatMPLoggedIn bool   `json:"wechat_mp_logged_in"`
	ArchiveTotal     int    `json:"archive_total"`
	SourcesExists    bool   `json:"sources_exists"`
	Error            string `json:"error,omitempty"`
}

// ResolveBgFeedsBin returns the configured or default installed bg-feeds.exe path if present.
func ResolveBgFeedsBin() string {
	if env := strings.TrimSpace(os.Getenv("GA_BG_FEEDS_BIN")); env != "" {
		if _, err := os.Stat(env); err == nil {
			return env
		}
		return ""
	}
	if _, err := os.Stat(defaultBgFeedsBin); err == nil {
		return defaultBgFeedsBin
	}
	return ""
}

func runBgFeedsCmdCtx(parent context.Context, timeout time.Duration, binPath string, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, binPath, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd.Output()
}

func runBgFeedsCmd(timeout time.Duration, binPath string, args ...string) ([]byte, error) {
	return runBgFeedsCmdCtx(context.Background(), timeout, binPath, args...)
}

// BgFeedsStatus checks local bg-feeds.exe login readiness and archive counts (read-only).
func BgFeedsStatus(binPath string) BgFeedsHealth {
	if strings.TrimSpace(binPath) == "" {
		return BgFeedsHealth{Available: false}
	}
	if _, err := os.Stat(binPath); err != nil {
		return BgFeedsHealth{Available: false, Error: "binary_not_found"}
	}
	out, err := runBgFeedsCmd(10*time.Second, binPath, "status")
	if err != nil {
		return BgFeedsHealth{Available: true, BinPath: binPath, Error: err.Error()}
	}
	var parsed struct {
		Auth struct {
			X struct {
				LoggedIn bool `json:"logged_in"`
			} `json:"x"`
			WeChatMP struct {
				LoggedIn bool `json:"logged_in"`
			} `json:"wechat_mp"`
		} `json:"auth"`
		Archive struct {
			Total int `json:"total"`
		} `json:"archive"`
		SourcesExists bool `json:"sources_exists"`
	}
	if jErr := json.Unmarshal(out, &parsed); jErr != nil {
		return BgFeedsHealth{Available: true, BinPath: binPath, Error: jErr.Error()}
	}
	return BgFeedsHealth{
		Available:        true,
		BinPath:          binPath,
		XLoggedIn:        parsed.Auth.X.LoggedIn,
		WeChatMPLoggedIn: parsed.Auth.WeChatMP.LoggedIn,
		ArchiveTotal:     parsed.Archive.Total,
		SourcesExists:    parsed.SourcesExists,
	}
}

type bgFeedsRecentResponse struct {
	Status     string         `json:"status"`
	ActionHint string         `json:"action_hint"`
	Items      []bgFeedsItem  `json:"items"`
}

type bgFeedsItem struct {
	Source       string `json:"source"`
	ExternalID   string `json:"external_id"`
	URL          string `json:"url"`
	AuthorHandle string `json:"author_handle"`
	AuthorName   string `json:"author_name"`
	Title        string `json:"title"`
	PublishedAt  string `json:"published_at"`
	Preview      string `json:"preview"`
}

// ParseBgFeedsRecentJSON converts `bg-feeds recent --json` output into deduplicated,
// strictly tainted ObservedEvents preserving mandatory original URLs.
func ParseBgFeedsRecentJSON(dataDir string, raw []byte) ([]ObservedEvent, string, error) {
	var resp bgFeedsRecentResponse
	if err := json.Unmarshal(raw, &resp); err != nil {
		return nil, "decode_error", err
	}
	if resp.Status != "ok" && resp.Status != "" {
		return nil, resp.Status, nil
	}
	cur := loadFeedCursor(dataDir)
	var added []ObservedEvent

	for _, it := range resp.Items {
		src := strings.ToLower(strings.TrimSpace(it.Source))
		extID := strings.TrimSpace(it.ExternalID)
		if extID == "" {
			extID = hashKey(it.URL + "|" + it.Title)
		}
		key := "bg:" + src + ":" + extID
		if cur.Seen[key] {
			continue
		}
		ch := "feed"
		if src == "x" {
			ch = "x"
		} else if strings.HasPrefix(src, "wechat") {
			ch = "wechat"
		}
		author := strings.TrimSpace(it.AuthorHandle)
		if author == "" {
			author = strings.TrimSpace(it.AuthorName)
		}
		if author == "" {
			author = src
		}
		title := strings.TrimSpace(it.Title)
		if title == "" {
			title = author + " post"
		}
		body := strings.TrimSpace(it.Preview)
		if u := strings.TrimSpace(it.URL); u != "" {
			if body != "" {
				body = fmt.Sprintf("%s\nURL: %s", body, u)
			} else {
				body = "URL: " + u
			}
		}
		ev, oErr := ObservePayload(ch, author, title, body)
		if oErr != nil {
			continue
		}
		if err := appendObservation(dataDir, ev); err == nil {
			cur.Seen[key] = true
			added = append(added, ev)
		}
	}
	saveFeedCursor(dataDir, cur)
	return added, "ok", nil
}

// PollBgFeeds runs optional read-only sync (when sources.yaml exists) and ingests recent
// X/WeChat archive items into observations.jsonl. Never bypasses auth or CAPTCHAs.
func PollBgFeeds(dataDir, binPath string, limit int) ([]ObservedEvent, string, error) {
	return PollBgFeedsWithContext(context.Background(), dataDir, binPath, limit)
}

// PollBgFeedsWithContext is the cancellation-aware variant of PollBgFeeds.
func PollBgFeedsWithContext(ctx context.Context, dataDir, binPath string, limit int) ([]ObservedEvent, string, error) {
	if strings.TrimSpace(binPath) == "" {
		return nil, "unavailable", nil
	}
	if limit <= 0 {
		limit = 20
	}
	st := BgFeedsStatus(binPath)
	if !st.Available {
		return nil, "unavailable", nil
	}
	if st.SourcesExists {
		syncOut, err := runBgFeedsCmdCtx(ctx, 45*time.Second, binPath, "sync", "--json")
		if err == nil {
			var sr struct {
				Status string `json:"status"`
			}
			if json.Unmarshal(syncOut, &sr) == nil && (sr.Status == "auth_required" || sr.Status == "challenge_required" || sr.Status == "verification_required") {
				return nil, sr.Status, nil
			}
		}
	}
	raw, err := runBgFeedsCmdCtx(ctx, 15*time.Second, binPath, "recent", "--json", "--limit", strconv.Itoa(limit))
	if err != nil {
		return nil, "recent_error", err
	}
	_ = os.MkdirAll(filepath.Join(dataDir), 0o700)
	return ParseBgFeedsRecentJSON(dataDir, raw)
}
