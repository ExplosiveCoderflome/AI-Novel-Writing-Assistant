package telegram

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"unicode/utf8"
)

func TestHandleUpdateEnforcesOwnerAndAckLatency(t *testing.T) {
	var mu sync.Mutex
	var sent []map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("mock telegram decode failed: %v", err)
		}
		mu.Lock()
		sent = append(sent, body)
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
		if _, err := w.Write([]byte(`{"ok":true}`)); err != nil {
			t.Errorf("mock telegram write failed: %v", err)
		}
	}))
	defer srv.Close()

	daemonSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/steer" {
			w.WriteHeader(http.StatusOK)
			if _, err := w.Write([]byte(`{"accepted":true}`)); err != nil {
				t.Errorf("mock daemon write failed: %v", err)
			}
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer daemonSrv.Close()

	cli := NewClient(Config{
		BotToken:    "test-token",
		OwnerChatID: 1001,
		APIBaseURL:  srv.URL,
		DaemonAddr:  daemonSrv.URL,
		DataDir:     t.TempDir(),
	})

	// 1. Third-party blocked strictly by Constitution 3.
	if err := cli.SendToOwner(9999, 1, "nope"); !errors.Is(err, ErrThirdPartySendBlocked) {
		t.Fatalf("expected ErrThirdPartySendBlocked, got %v", err)
	}
	_, env3, err := cli.HandleUpdate(Update{
		UpdateID: 1,
		Message:  &Message{MessageID: 10, Chat: Chat{ID: 9999}, Text: "hijack"},
	})
	if !errors.Is(err, ErrUnauthorizedSender) || !env3.Tainted {
		t.Fatalf("expected unauthorized tainted observation, got env=%+v err=%v", env3, err)
	}

	// 2. Owner command -> <1s Ack + threaded <=450 rune pyramid reply.
	ackMs, envOwn, err := cli.HandleUpdate(Update{
		UpdateID: 2,
		Message: &Message{
			MessageID:      20,
			Chat:           Chat{ID: 1001},
			Text:           "focus on stage2",
			ReplyToMessage: &Message{MessageID: 15},
		},
	})
	if err != nil {
		t.Fatalf("owner command failed: %v", err)
	}
	if ackMs >= 1000.0 {
		t.Fatalf("ack latency too high: %.3f ms", ackMs)
	}
	if envOwn.InReplyTo != "<tg-msg-15@generalagent.local>" {
		t.Fatalf("expected RFC 822 InReplyTo, got %q", envOwn.InReplyTo)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(sent) != 2 {
		t.Fatalf("expected 2 outbound messages (Ack + Pyramid) to owner only, got %d", len(sent))
	}
	replyText, _ := sent[1]["text"].(string)
	if utf8.RuneCountInString(replyText) > 450 {
		t.Fatalf("pyramid reply exceeded 450 runes: %d", utf8.RuneCountInString(replyText))
	}
}
