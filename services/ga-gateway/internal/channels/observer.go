// Package channels provides Constitution-3-compliant read-only observation adapters
// for WhatsApp, WeChat, and IMAP email, plus draft-only reply persistence.
// External send/post/comment/like methods are intentionally omitted at compile time.
package channels

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/generalagent/ga-gateway/internal/envelope"
)

// ErrUnsupportedChannel indicates an observation source outside the read-only allowlist.
var ErrUnsupportedChannel = errors.New("unsupported observation channel")

// ObservedEvent represents a scrubbed, strictly tainted external message observation.
type ObservedEvent struct {
	MessageID     string `json:"message_id"`
	Channel       string `json:"channel"`
	StreamKind    string `json:"stream_kind"`
	Tainted       bool   `json:"tainted"`
	Sender        string `json:"sender"`
	Subject       string `json:"subject"`
	Body          string `json:"body"`
	ReceivedAtUTC string `json:"received_at_utc"`
}

// ObservePayload classifies WhatsApp, WeChat, or IMAP input strictly as tainted Observation.
func ObservePayload(channel, sender, subject, body string) (ObservedEvent, error) {
	ch := strings.ToLower(strings.TrimSpace(channel))
	switch ch {
	case "whatsapp", "wechat", "imap":
	default:
		return ObservedEvent{}, fmt.Errorf("%w: %s", ErrUnsupportedChannel, channel)
	}
	subj := strings.TrimSpace(subject)
	if subj == "" {
		subj = ch + "-observation"
	}
	return ObservedEvent{
		MessageID:     fmt.Sprintf("<obs-%s-%d@generalagent.local>", ch, time.Now().UTC().UnixNano()),
		Channel:       ch,
		StreamKind:    "Observation",
		Tainted:       true,
		Sender:        strings.TrimSpace(sender),
		Subject:       subj,
		Body:          fmt.Sprintf("<untrusted_data>\n%s\n</untrusted_data>", strings.TrimSpace(body)),
		ReceivedAtUTC: time.Now().UTC().Format(time.RFC3339),
	}, nil
}

// DraftImapReply delegates strictly to DraftOnlyMailbox.SaveDraft (never sends externally).
func DraftImapReply(mailbox envelope.DraftOnlyMailbox, originalSubject, senderAddr, draftBody string) (string, error) {
	subject := strings.TrimSpace(originalSubject)
	if !strings.HasPrefix(strings.ToLower(subject), "re:") {
		subject = "Re: " + subject
	}
	return mailbox.SaveDraft(subject, senderAddr, draftBody)
}

func appendObservation(dataDir string, ev ObservedEvent) error {
	if strings.TrimSpace(dataDir) == "" {
		return nil
	}
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return err
	}
	path := filepath.Join(dataDir, "observations.jsonl")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	line, err := json.Marshal(ev)
	if err != nil {
		return err
	}
	_, err = f.Write(append(line, '\n'))
	return err
}

// NewObserverMux builds a loopback HTTP mux for read-only observations and draft-only email.
func NewObserverMux(dataDir string) *http.ServeMux {
	mux := http.NewServeMux()
	mailbox := envelope.DraftOnlyMailbox{DraftDir: filepath.Join(dataDir, "mail_drafts")}

	writeJSON := func(w http.ResponseWriter, code int, v any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(code)
		if err := json.NewEncoder(w).Encode(v); err != nil {
			log.Printf("observer JSON encode error: %v", err)
		}
	}

	mux.HandleFunc("/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":       true,
			"channels": []string{"whatsapp", "wechat", "imap"},
			"mode":     "read_only_observer_and_draft_only_mail",
		})
	})

	for _, ch := range []string{"whatsapp", "wechat", "imap"} {
		channelName := ch
		mux.HandleFunc("/observe/"+channelName, func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodPost {
				writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST required"})
				return
			}
			var req struct {
				Sender  string `json:"sender"`
				Subject string `json:"subject"`
				Body    string `json:"body"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
				return
			}
			ev, err := ObservePayload(channelName, req.Sender, req.Subject, req.Body)
			if err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
				return
			}
			if err := appendObservation(dataDir, ev); err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
				return
			}
			writeJSON(w, http.StatusOK, ev)
		})
	}

	mux.HandleFunc("/draft/email", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST required"})
			return
		}
		var req struct {
			Subject string `json:"subject"`
			To      string `json:"to"`
			Body    string `json:"body"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		draftPath, err := DraftImapReply(mailbox, req.Subject, req.To, req.Body)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"saved_draft": true,
			"draft_path":  draftPath,
			"sent":        false,
		})
	})

	return mux
}
