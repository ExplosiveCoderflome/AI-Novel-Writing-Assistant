package channels

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/generalagent/ga-gateway/internal/envelope"
)

func TestObserveAndDraftOnlyEnforcement(t *testing.T) {
	if _, err := ObservePayload("sms_send", "a", "b", "c"); !errors.Is(err, ErrUnsupportedChannel) {
		t.Fatalf("expected ErrUnsupportedChannel, got %v", err)
	}
	dir := t.TempDir()
	ev, err := ObservePayload("whatsapp", "+15550001", "Digest", "hello")
	if err != nil || !ev.Tainted || ev.StreamKind != "Observation" || !strings.Contains(ev.Body, "<untrusted_data>") {
		t.Fatalf("unexpected event: %+v err=%v", ev, err)
	}

	draftPath, err := DraftImapReply(envelope.DraftOnlyMailbox{DraftDir: dir}, "Question", "peer@example.org", "draft reply")
	if err != nil {
		t.Fatalf("DraftImapReply failed: %v", err)
	}
	raw, err := os.ReadFile(draftPath)
	if err != nil || !strings.Contains(string(raw), "DRAFT_ONLY_NO_SEND") || !strings.Contains(string(raw), "Subject: Re: Question") {
		t.Fatalf("unexpected draft file: %q err=%v", string(raw), err)
	}

	mux := NewObserverMux(dir)
	req := httptest.NewRequest(http.MethodPost, "/observe/wechat", bytes.NewBufferString(`{"sender":"wx","subject":"note","body":"status"}`))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var decoded ObservedEvent
	if err := json.Unmarshal(rec.Body.Bytes(), &decoded); err != nil || !decoded.Tainted {
		t.Fatalf("unexpected decoded response: %+v err=%v", decoded, err)
	}
}
