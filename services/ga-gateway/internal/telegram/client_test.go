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
		switch r.URL.Path {
		case "/steer":
			w.WriteHeader(http.StatusOK)
			if _, err := w.Write([]byte(`{"accepted":true}`)); err != nil {
				t.Errorf("mock daemon write failed: %v", err)
			}
		case "/status":
			w.WriteHeader(http.StatusOK)
			if _, err := w.Write([]byte(`{"halted":false,"queued_steers":1,"uptime_secs":12.3,"version":"0.1.0"}`)); err != nil {
				t.Errorf("mock daemon status write failed: %v", err)
			}
		case "/gpu":
			w.WriteHeader(http.StatusOK)
			if _, err := w.Write([]byte(`{"name":"RTX 4090","used_mib":2000,"total_mib":24564,"utilization_pct":5,"within_22gb_cap":true}`)); err != nil {
				t.Errorf("mock daemon gpu write failed: %v", err)
			}
		case "/relay":
			w.WriteHeader(http.StatusOK)
			if _, err := w.Write([]byte(`{"restored_reply":"活着，本地运行正常。"}`)); err != nil {
				t.Errorf("mock daemon relay write failed: %v", err)
			}
		default:
			w.WriteHeader(http.StatusNotFound)
		}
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

	// 2. Owner /steer command -> <1s Ack + threaded <=450 rune reply.
	ackMs, envOwn, err := cli.HandleUpdate(Update{
		UpdateID: 2,
		Message: &Message{
			MessageID:      20,
			Chat:           Chat{ID: 1001},
			Text:           "/steer focus on stage2",
			ReplyToMessage: &Message{MessageID: 15},
		},
	})
	if err != nil {
		t.Fatalf("owner /steer command failed: %v", err)
	}
	if ackMs >= 1000.0 {
		t.Fatalf("ack latency too high: %.3f ms", ackMs)
	}
	if envOwn.InReplyTo != "<tg-msg-15@generalagent.local>" {
		t.Fatalf("expected RFC 822 InReplyTo, got %q", envOwn.InReplyTo)
	}

	// 3. Owner /status command.
	if _, _, err := cli.HandleUpdate(Update{
		UpdateID: 3,
		Message:  &Message{MessageID: 21, Chat: Chat{ID: 1001}, Text: "/status"},
	}); err != nil {
		t.Fatalf("owner /status command failed: %v", err)
	}

	// 4. Owner natural-language chat -> routed to POST /relay brain.
	if _, _, err := cli.HandleUpdate(Update{
		UpdateID: 4,
		Message:  &Message{MessageID: 22, Chat: Chat{ID: 1001}, Text: "你活着吗"},
	}); err != nil {
		t.Fatalf("owner chat relay failed: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(sent) != 6 {
		t.Fatalf("expected 6 outbound messages (3*(Ack+Reply)) to owner only, got %d", len(sent))
	}
	chatReply, _ := sent[5]["text"].(string)
	if chatReply != "活着，本地运行正常。" {
		t.Fatalf("expected live relay reply, got %q", chatReply)
	}
	if utf8.RuneCountInString(chatReply) > 450 {
		t.Fatalf("reply exceeded 450 runes: %d", utf8.RuneCountInString(chatReply))
	}
}
