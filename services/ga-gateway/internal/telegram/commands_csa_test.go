package telegram

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCsaAuditCommandAndCallbacks(t *testing.T) {
	var seenAudit, seenDecision string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		switch r.URL.Path {
		case "/security/csa/audit":
			seenAudit, _ = body["alias"].(string)
			_, _ = w.Write([]byte(`{"accepted":true,"run_id":"audit-1234","alias":"generalagent","mode":"passive"}`))
		case "/security/csa/approve":
			seenDecision, _ = body["decision"].(string)
			_, _ = w.Write([]byte(`{"approval_id":"csa-1122","decision":"approved"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	cli := NewClient(Config{OwnerChatID: 42, DaemonAddr: srv.URL})
	reply, handled, err := cli.handleCsaAuditCommand("generalagent")
	if err != nil || !handled || seenAudit != "generalagent" || !strings.Contains(reply, "audit-1234") {
		t.Fatalf("unexpected audit result: handled=%v err=%v alias=%q reply=%q", handled, err, seenAudit, reply)
	}
	if _, _, err := cli.HandleUpdate(Update{
		UpdateID: 9,
		CallbackQuery: &CallbackQuery{ID: "cb-csa", From: User{ID: 42}, Data: "csa:approve:csa-1122"},
	}); err != nil {
		t.Fatalf("csa callback failed: %v", err)
	}
	if seenDecision != "approve" {
		t.Fatalf("expected decision=approve, got %q", seenDecision)
	}
}
