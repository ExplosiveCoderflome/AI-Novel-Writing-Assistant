package telegram

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

func TestBrainCommandAndOneTapCallbacks(t *testing.T) {
	var mu sync.Mutex
	var reviews []string
	var sent []string
	var btnData []string

	mockDaemon := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/brain/status":
			_, _ = w.Write([]byte(`{"ok":true,"available":true,"manifest_version":100,"genes_count":33,"staging_count":55,"pending_proposals":2,"stale_proposals":1,"conflicts_files":11,"machines":[{"machine":"win-gaming","last_age":"1m ago"},{"machine":"macos","last_age":"2h ago"}],"peer_alerts":[{"machine":"macos","message":"CLI auth expired"}],"proposals":[{"proposal_id":"prop-1","short_id":"a95da4db0085","kind":"conflict","title":"Match Shell Tool","scope":"agent:cc","incoming_text":"Run PowerShell cmdlets via PowerShell tool.","is_stale":false,"is_advisory":false},{"proposal_id":"prop-2","short_id":"112233445566","kind":"narrow_violation","title":"Narrow check","scope":"global","incoming_text":"Review narrow rule.","is_stale":true,"is_advisory":true}]}`))
		case "/brain/review":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			reviews = append(reviews, body["proposal_id"].(string)+":"+body["decision"].(string))
			mu.Unlock()
			_, _ = w.Write([]byte(`{"ok":true}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer mockDaemon.Close()

	mockTG := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		if txt, ok := body["text"].(string); ok {
			sent = append(sent, txt)
		}
		if rm, ok := body["reply_markup"].(map[string]any); ok {
			if rows, ok := rm["inline_keyboard"].([]any); ok {
				for _, row := range rows {
					for _, btn := range row.([]any) {
						if d, ok := btn.(map[string]any)["callback_data"].(string); ok {
							btnData = append(btnData, d)
						}
					}
				}
			}
		}
		mu.Unlock()
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer mockTG.Close()

	cli := NewClient(Config{
		BotToken:    "tok",
		OwnerChatID: 42,
		APIBaseURL:  mockTG.URL,
		DaemonAddr:  mockDaemon.URL,
		DataDir:     t.TempDir(),
	})

	if _, _, err := cli.HandleUpdate(Update{
		UpdateID: 40,
		Message:  &Message{MessageID: 50, Chat: Chat{ID: 42}, Text: "待审提案"},
	}); err != nil {
		t.Fatalf("待审提案 failed: %v", err)
	}
	for _, cb := range []string{"br:a:a95da4db0085", "br:r:a95da4db0085", "br:d:a95da4db0085", "br:n:1"} {
		if _, _, err := cli.HandleUpdate(Update{
			UpdateID: 41,
			CallbackQuery: &CallbackQuery{
				ID:      "cb-br",
				From:    User{ID: 42},
				Message: &Message{MessageID: 51, Chat: Chat{ID: 42}, Text: "大脑待审提案"},
				Data:    cb,
			},
		}); err != nil {
			t.Fatalf("callback %q failed: %v", cb, err)
		}
	}

	mu.Lock()
	defer mu.Unlock()
	if len(reviews) != 3 || reviews[0] != "a95da4db0085:approve" || reviews[1] != "a95da4db0085:reject" || reviews[2] != "a95da4db0085:defer" {
		t.Fatalf("unexpected reviews: %+v", reviews)
	}
	joined := strings.Join(sent, "\n")
	for _, want := range []string{"my-agent-brain v100", "CLI auth expired", "Match Shell Tool", "确认知晓"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing %q in sent messages:\n%s", want, joined)
		}
	}
	if len(btnData) == 0 {
		t.Fatal("expected inline callback buttons")
	}
}

func TestBuildProposalCardShowsFullContextWithoutTruncation(t *testing.T) {
	cli := NewClient(Config{OwnerChatID: 42})
	fullRule := "**Wrap /usr/bin/python3 Instead of Symlinking as python**: Apple's stub dispatches on argv[0] and fails with \"xcode-select: Failed to locate 'python'\". Use an executable shell wrapper (exec /usr/bin/python3 \"$@\") or a non-stub Python binary."
	card, _ := cli.buildProposalCard(brainProposal{
		ProposalID:        "conflict-2026-12-29-macos-002",
		ShortID:           "deadbeef1234",
		Kind:              "conflict",
		KindZh:            "容量受限暂停（非规则打架）",
		Title:             "Paused card '2026-12-29-macos-002' (os:macos)",
		Scope:             "os:macos",
		SourceZh:          "macos/codex · 已实测修复硬错",
		WhyPausedZh:       "技能数量/索引已达上限（非内容矛盾）",
		RecommendationZh:  "建议按近期需要批准或推迟7天",
		IncomingText:      fullRule,
		ProposalRationale: "Replacing symlink with exec wrapper passed 31/31 test files.",
	}, 0, 19)
	for _, want := range []string{"容量受限暂停", "建议按近期需要批准", "macos/codex", "暂停原因", fullRule, "31/31 test files"} {
		if !strings.Contains(card, want) {
			t.Fatalf("missing %q in rich card:\n%s", want, card)
		}
	}
}
