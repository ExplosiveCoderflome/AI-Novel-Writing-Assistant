package telegram

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

func TestNaturalMissionDispatchAndCallbacks(t *testing.T) {
	var mu sync.Mutex
	var calls []string
	var sentTexts []string

	daemon := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		calls = append(calls, r.Method+" "+r.URL.Path)
		mu.Unlock()
		switch r.URL.Path {
		case "/missions/classify":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			txt, _ := body["text"].(string)
			if strings.Contains(txt, "转账") {
				_, _ = w.Write([]byte(`{"is_mission":false,"blocked":true,"reason":"finance blocked"}`))
				return
			}
			if strings.Contains(txt, "重构") {
				_, _ = w.Write([]byte(`{"is_mission":true,"confidence":0.72,"worker":"agy","workspace_alias":"generalagent","workspace_mode":"worktree","clean_prompt":"重构脚本","reason_zh":"涉及代码改动","auto_execute":false,"needs_confirm":true,"proposal_id":"mp-1122aabb"}`))
				return
			}
			_, _ = w.Write([]byte(`{"is_mission":true,"confidence":0.92,"worker":"hermes","workspace_alias":"xagent","workspace_mode":"ro","clean_prompt":"整理 RAG 简报","auto_execute":true,"needs_confirm":false}`))
		case "/missions/run":
			_, _ = w.Write([]byte(`{"accepted":true,"mission":{"id":"msn-auto01","worker":"hermes","prompt":"整理 RAG 简报"}}`))
		case "/missions/confirm":
			_, _ = w.Write([]byte(`{"accepted":true,"mission":{"id":"msn-conf01","worker":"agy","prompt":"重构脚本"}}`))
		case "/missions/export-branch":
			_, _ = w.Write([]byte(`{"exported":true,"branch":"mission/msn-conf01","commit_sha":"abc1234","files_changed":2}`))
		case "/recipes/schedule":
			_, _ = w.Write([]byte(`{"target_id":"recipe-daily-brief","cadence_secs":86400}`))
		case "/recipes/unschedule":
			_, _ = w.Write([]byte(`{"target_id":"recipe-daily-brief","archived":true}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer daemon.Close()

	tg := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		if txt, ok := body["text"].(string); ok {
			mu.Lock()
			sentTexts = append(sentTexts, txt)
			mu.Unlock()
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer tg.Close()

	cli := NewClient(Config{
		BotToken:    "tok",
		OwnerChatID: 123,
		APIBaseURL:  tg.URL,
		DaemonAddr:  strings.TrimPrefix(daemon.URL, "http://"),
	})

	// Auto-execute flow
	if _, _, err := cli.HandleUpdate(Update{UpdateID: 1, Message: &Message{MessageID: 1, Chat: Chat{ID: 123}, Text: "帮我整理 xagent 的 RAG 简报"}}); err != nil {
		t.Fatalf("auto dispatch failed: %v", err)
	}
	// Confirm proposal flow
	if _, _, err := cli.HandleUpdate(Update{UpdateID: 2, Message: &Message{MessageID: 2, Chat: Chat{ID: 123}, Text: "帮我重构脚本"}}); err != nil {
		t.Fatalf("confirm dispatch failed: %v", err)
	}
	// Blocked finance prompt
	if _, _, err := cli.HandleUpdate(Update{UpdateID: 3, Message: &Message{MessageID: 3, Chat: Chat{ID: 123}, Text: "帮我转账 100"}}); err != nil {
		t.Fatalf("blocked dispatch error: %v", err)
	}
	// Export branch callback
	if _, _, err := cli.HandleUpdate(Update{UpdateID: 4, CallbackQuery: &CallbackQuery{ID: "cb1", From: User{ID: 123}, Data: "msn:export:msn-conf01"}}); err != nil {
		t.Fatalf("export callback failed: %v", err)
	}
	// Schedule and unschedule commands
	if _, _, err := cli.HandleUpdate(Update{UpdateID: 5, Message: &Message{MessageID: 5, Chat: Chat{ID: 123}, Text: "/schedule daily-brief daily"}}); err != nil {
		t.Fatalf("schedule cmd failed: %v", err)
	}
	if _, _, err := cli.HandleUpdate(Update{UpdateID: 6, Message: &Message{MessageID: 6, Chat: Chat{ID: 123}, Text: "/unschedule daily-brief"}}); err != nil {
		t.Fatalf("unschedule cmd failed: %v", err)
	}

	mu.Lock()
	joined := strings.Join(sentTexts, "\n")
	mu.Unlock()
	for _, want := range []string{"msn-auto01", "这看起来像一个多步交付任务", "已拦截", "mission/msn-conf01", "recipe-daily-brief", "已归档停用"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing expected text %q in:\n%s", want, joined)
		}
	}
}
