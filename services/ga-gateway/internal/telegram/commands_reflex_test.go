package telegram

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

func TestReflexCommands(t *testing.T) {
	var mu sync.Mutex
	var sent []string

	daemon := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/reflexes":
			_, _ = w.Write([]byte(`{"count":2,"reflexes":[{"slug":"nl-intent-router","version":1,"status":"active","code_bytes":3200,"hit_count":5,"abstain_count":1,"fail_count":0,"avg_latency_ms":24,"tokens_saved_est":2100}]}`))
		case "/reflexes/compile":
			_, _ = w.Write([]byte(`{"compiled":true,"slug":"daily-digest","version":1,"status":"shadow"}`))
		case "/reflexes/heal":
			_, _ = w.Write([]byte(`{"healed":true,"slug":"nl-intent-router","from_version":1,"to_version":2}`))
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
			sent = append(sent, txt)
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

	for _, txt := range []string{"条件反射", "/compile daily-digest", "/heal nl-intent-router"} {
		if _, _, err := cli.HandleUpdate(Update{UpdateID: 1, Message: &Message{MessageID: 1, Chat: Chat{ID: 123}, Text: txt}}); err != nil {
			t.Fatalf("%s failed: %v", txt, err)
		}
	}
	mu.Lock()
	joined := strings.Join(sent, "\n")
	mu.Unlock()
	for _, want := range []string{"nl-intent-router", "2100 tok", "daily-digest", "v1 → v2"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing %q in:\n%s", want, joined)
		}
	}
}
