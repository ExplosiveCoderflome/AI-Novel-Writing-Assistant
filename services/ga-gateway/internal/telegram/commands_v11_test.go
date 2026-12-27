package telegram

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

func TestV11CommandsAndOwnerOnlyFlow(t *testing.T) {
	var mu sync.Mutex
	var hitPaths []string
	var sent []string

	mockDaemon := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		hitPaths = append(hitPaths, r.Method+" "+r.URL.Path)
		mu.Unlock()
		switch r.URL.Path {
		case "/memory/remember":
			_, _ = w.Write([]byte(`{"saved":true}`))
		case "/memory/recall":
			_, _ = w.Write([]byte(`{"lessons":[{"domain":"aws","title":"S3 outside VPC"}],"kb_hits":[{"category":"Agents","title":"Harness Notes"}]}`))
		case "/autonomy/decide":
			_, _ = w.Write([]byte(`{"resolved":true}`))
		case "/backup/run":
			_, _ = w.Write([]byte(`{"file_count":4,"encrypted_bytes":1024,"archive_path":"G:\\backup.gabak"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer mockDaemon.Close()

	mockObs := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"digest":"Brief: 1 item"}`))
	}))
	defer mockObs.Close()

	mockTG := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		if txt, ok := body["text"].(string); ok {
			sent = append(sent, txt)
		}
		mu.Unlock()
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer mockTG.Close()

	cli := NewClient(Config{
		BotToken:     "tok",
		OwnerChatID:  42,
		APIBaseURL:   mockTG.URL,
		DaemonAddr:   mockDaemon.URL,
		ObserverAddr: mockObs.URL,
		DataDir:      t.TempDir(),
	})

	for _, text := range []string{
		"/remember chat_style=concise",
		"/recall harness",
		"/approve gate-abc looks good",
		"/backup",
		"/brief",
	} {
		if _, _, err := cli.HandleUpdate(Update{
			UpdateID: 1,
			Message:  &Message{MessageID: 1, Chat: Chat{ID: 42}, Text: text},
		}); err != nil {
			t.Fatalf("command %q failed: %v", text, err)
		}
	}

	mu.Lock()
	defer mu.Unlock()
	joined := strings.Join(sent, "\n---\n")
	for _, expect := range []string{"Harness Notes", "gate-abc -> approved", "VaultExcluded=true", "Brief: 1 item"} {
		if !strings.Contains(joined, expect) {
			t.Fatalf("missing %q in replies:\n%s", expect, joined)
		}
	}
}
