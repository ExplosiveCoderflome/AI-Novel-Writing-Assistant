package telegram

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

func TestMailCommandsAndCallbacks(t *testing.T) {
	var mu sync.Mutex
	var sentTexts []string
	var draftCalled bool
	var missionCalled bool

	obs := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/mail/recent":
			_, _ = w.Write([]byte(`{"imap_enabled":true,"account":"uncleclaw56@gmail.com","count":1,"items":[{"short_id":"aa11bb22","sender":"Google Cloud <noreply@google.com>","subject":"Pricing Update","snippet":"API limit notice"}]}`))
		case "/mail/item":
			_, _ = w.Write([]byte(`{"short_id":"aa11bb22","sender":"Google Cloud <noreply@google.com>","subject":"Pricing Update","snippet":"API limit notice"}`))
		case "/draft/email":
			mu.Lock()
			draftCalled = true
			mu.Unlock()
			_, _ = w.Write([]byte(`{"saved_draft":true,"imap_drafted":true,"sent":false}`))
		case "/feeds/poll":
			_, _ = w.Write([]byte(`{"ok":true,"imap_added":2}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer obs.Close()

	daemon := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/relay":
			_, _ = w.Write([]byte(`{"restored_reply":"Thanks for the heads-up, we will review it."}`))
		case "/missions/run":
			mu.Lock()
			missionCalled = true
			mu.Unlock()
			_, _ = w.Write([]byte(`{"accepted":true,"mission":{"id":"msn-mail01","worker":"hermes"}}`))
		case "/reflexes/run":
			_, _ = w.Write([]byte(`{"outcome":"hit","output":{"items":[{"category":"cloud_billing_alert"}]}}`))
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
		BotToken:     "tok",
		OwnerChatID:  123,
		APIBaseURL:   tg.URL,
		DaemonAddr:   strings.TrimPrefix(daemon.URL, "http://"),
		ObserverAddr: strings.TrimPrefix(obs.URL, "http://"),
	})

	if _, _, err := cli.HandleUpdate(Update{UpdateID: 1, Message: &Message{MessageID: 1, Chat: Chat{ID: 123}, Text: "看邮件"}}); err != nil {
		t.Fatalf("plain mail lookup failed: %v", err)
	}
	if _, _, err := cli.HandleUpdate(Update{UpdateID: 2, CallbackQuery: &CallbackQuery{ID: "cb1", From: User{ID: 123}, Data: "mail:draft:aa11bb22"}}); err != nil {
		t.Fatalf("mail draft callback failed: %v", err)
	}
	if _, _, err := cli.HandleUpdate(Update{UpdateID: 3, CallbackQuery: &CallbackQuery{ID: "cb2", From: User{ID: 123}, Data: "mail:mission:aa11bb22"}}); err != nil {
		t.Fatalf("mail mission callback failed: %v", err)
	}
	if _, _, err := cli.HandleUpdate(Update{UpdateID: 4, CallbackQuery: &CallbackQuery{ID: "cb3", From: User{ID: 123}, Data: "mail:poll"}}); err != nil {
		t.Fatalf("mail poll callback failed: %v", err)
	}

	mu.Lock()
	joined := strings.Join(sentTexts, "\n")
	dOk, mOk := draftCalled, missionCalled
	mu.Unlock()
	if !dOk || !mOk {
		t.Fatalf("expected draftCalled=%v missionCalled=%v", dOk, mOk)
	}
	for _, want := range []string{"💰[云账单]", "Pricing Update", "已存入 Gmail 草稿箱", "msn-mail01"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing %q in:\n%s", want, joined)
		}
	}
}
