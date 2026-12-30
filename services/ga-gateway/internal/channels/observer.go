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
	"strconv"
	"strings"
	"time"

	"github.com/generalagent/ga-gateway/internal/envelope"
)

// ErrUnsupportedChannel indicates an observation source outside the read-only allowlist.
var ErrUnsupportedChannel = errors.New("unsupported observation channel")

// ObservedEvent represents a scrubbed, strictly tainted external message observation.
type ObservedEvent struct {
	MessageID         string   `json:"message_id"`
	Channel           string   `json:"channel"`
	StreamKind        string   `json:"stream_kind"`
	Tainted           bool     `json:"tainted"`
	InjectionDetected bool     `json:"injection_detected,omitempty"`
	InjectionSignals  []string `json:"injection_signals,omitempty"`
	Sender            string   `json:"sender"`
	Subject           string   `json:"subject"`
	Body              string   `json:"body"`
	ReceivedAtUTC     string   `json:"received_at_utc"`
}

// ObservePayload classifies external input strictly as tainted Observation after purifying
// hidden HTML/CSS/bidi characters and detecting prompt-injection directives.
func ObservePayload(channel, sender, subject, body string) (ObservedEvent, error) {
	ch := strings.ToLower(strings.TrimSpace(channel))
	switch ch {
	case "whatsapp", "wechat", "imap", "feed", "x":
	default:
		return ObservedEvent{}, fmt.Errorf("%w: %s", ErrUnsupportedChannel, channel)
	}
	subj := strings.TrimSpace(subject)
	if subj == "" {
		subj = ch + "-observation"
	}
	cleanSubj, subjSigs := PurifyExternalText(subj)
	cleanBody, bodySigs := PurifyExternalText(body)
	sigs := append(subjSigs, bodySigs...)
	return ObservedEvent{
		MessageID:         fmt.Sprintf("<obs-%s-%d@generalagent.local>", ch, time.Now().UTC().UnixNano()),
		Channel:           ch,
		StreamKind:        "Observation",
		Tainted:           true,
		InjectionDetected: len(sigs) > 0,
		InjectionSignals:  sigs,
		Sender:            strings.TrimSpace(sender),
		Subject:           cleanSubj,
		Body:              fmt.Sprintf("<untrusted_data>\n%s\n</untrusted_data>", cleanBody),
		ReceivedAtUTC:     time.Now().UTC().Format(time.RFC3339),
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
	// Route injection-flagged observations into quarantine so they never reach /brief.
	fileName := "observations.jsonl"
	if ev.InjectionDetected {
		fileName = "quarantine_observations.jsonl"
	}
	path := filepath.Join(dataDir, fileName)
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

// NotifyButton represents an optional inline button pushed with an owner-only notification.
type NotifyButton struct {
	Text         string `json:"text"`
	CallbackData string `json:"callback_data"`
}

// NewObserverMux builds a loopback HTTP mux for read-only observations and draft-only email.
func NewObserverMux(dataDir string) *http.ServeMux {
	return NewObserverMuxWithButtons(dataDir, nil)
}

// NewObserverMuxWithNotify builds the observer mux with an owner-only notification hook.
func NewObserverMuxWithNotify(dataDir string, ownerNotify func(string) error) *http.ServeMux {
	if ownerNotify == nil {
		return NewObserverMuxWithButtons(dataDir, nil)
	}
	return NewObserverMuxWithButtons(dataDir, func(text string, _ [][]NotifyButton) error {
		return ownerNotify(text)
	})
}

// NewObserverMuxWithButtons builds the observer mux with an owner-only notification hook
// supporting optional Telegram inline keyboard buttons (Constitution 3).
func NewObserverMuxWithButtons(dataDir string, ownerNotify func(string, [][]NotifyButton) error) *http.ServeMux {
	return NewObserverMuxWithHooks(dataDir, ownerNotify, nil)
}

// NewObserverMuxWithHooks builds the observer mux with owner-only notification and file delivery hooks.
func NewObserverMuxWithHooks(
	dataDir string,
	ownerNotify func(string, [][]NotifyButton) error,
	ownerDeliverFile func(absPath, caption string) error,
) *http.ServeMux {
	mux := http.ServeMux{}
	mailbox := envelope.DraftOnlyMailbox{DraftDir: filepath.Join(dataDir, "mail_drafts")}

	writeJSON := func(w http.ResponseWriter, code int, v any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(code)
		if err := json.NewEncoder(w).Encode(v); err != nil {
			log.Printf("observer JSON encode error: %v", err)
		}
	}

	mux.HandleFunc("/health", func(w http.ResponseWriter, _ *http.Request) {
		_, imapOn := LoadImapConfigFromEnv()
		bgStatus := BgFeedsStatus(ResolveBgFeedsBin())
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":            true,
			"channels":      []string{"whatsapp", "wechat", "imap", "feed", "x"},
			"mode":          "read_only_observer_and_draft_only_mail",
			"imap_enabled":  imapOn,
			"feeds_enabled": len(LoadFeedURLsFromEnv()) > 0,
			"bg_feeds":      bgStatus,
		})
	})

	for _, ch := range []string{"whatsapp", "wechat", "imap", "feed", "x"} {
		channelName := ch
		mux.HandleFunc("/observe/"+channelName, func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodPost {
				writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST required"})
				return
			}
			if !VerifyLocalToken(dataDir, r.Host, r.Header.Get("X-GA-Token")) {
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized local token"})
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
		if !VerifyLocalToken(dataDir, r.Host, r.Header.Get("X-GA-Token")) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized local token"})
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
		imapDrafted := false
		if cfg, ok := LoadImapConfigFromEnv(); ok {
			if err := NewImapReadOnlyClient(cfg, dataDir).AppendDraft(req.Subject, req.To, req.Body); err == nil {
				imapDrafted = true
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"saved_draft":  true,
			"draft_path":   draftPath,
			"imap_drafted": imapDrafted,
			"sent":         false,
		})
	})

	mux.HandleFunc("/observations", func(w http.ResponseWriter, r *http.Request) {
		if !VerifyLocalToken(dataDir, r.Host, r.Header.Get("X-GA-Token")) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized local token"})
			return
		}
		limit := 20
		if q, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && q > 0 && q <= 100 {
			limit = q
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": TailObservations(dataDir, limit)})
	})

	mux.HandleFunc("/mail/recent", func(w http.ResponseWriter, r *http.Request) {
		if !VerifyLocalToken(dataDir, r.Host, r.Header.Get("X-GA-Token")) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized local token"})
			return
		}
		limit := 8
		if q, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && q > 0 && q <= 50 {
			limit = q
		}
		includeSelf := r.URL.Query().Get("all") == "1" || strings.EqualFold(r.URL.Query().Get("all"), "true")
		cfg, imapOn := LoadImapConfigFromEnv()
		items := ListRecentMail(dataDir, limit, includeSelf, cfg.User)
		writeJSON(w, http.StatusOK, map[string]any{
			"items":        items,
			"count":        len(items),
			"imap_enabled": imapOn,
			"account":      cfg.User,
		})
	})

	mux.HandleFunc("/mail/item", func(w http.ResponseWriter, r *http.Request) {
		if !VerifyLocalToken(dataDir, r.Host, r.Header.Get("X-GA-Token")) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized local token"})
			return
		}
		cfg, _ := LoadImapConfigFromEnv()
		item, ok := FindMailByShortID(dataDir, r.URL.Query().Get("id"), cfg.User)
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "mail item not found"})
			return
		}
		writeJSON(w, http.StatusOK, item)
	})

	mux.HandleFunc("/brief", func(w http.ResponseWriter, r *http.Request) {
		if !VerifyLocalToken(dataDir, r.Host, r.Header.Get("X-GA-Token")) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized local token"})
			return
		}
		limit := 5
		if q, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && q > 0 && q <= 15 {
			limit = q
		}
		writeJSON(w, http.StatusOK, map[string]any{"digest": BuildSanitizedDigest(dataDir, limit)})
	})

	mux.HandleFunc("/feeds/poll", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST required"})
			return
		}
		if !VerifyLocalToken(dataDir, r.Host, r.Header.Get("X-GA-Token")) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized local token"})
			return
		}
		addedFeeds, _ := PollFeeds(dataDir, LoadFeedURLsFromEnv())
		bgAdded, bgStatus, _ := PollBgFeeds(dataDir, ResolveBgFeedsBin(), 20)
		addedImap := 0
		if cfg, ok := LoadImapConfigFromEnv(); ok {
			if evs, err := NewImapReadOnlyClient(cfg, dataDir).PollRecent(10); err == nil {
				addedImap = len(evs)
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":             true,
			"feeds_added":    len(addedFeeds),
			"bgfeeds_added":  len(bgAdded),
			"bgfeeds_status": bgStatus,
			"imap_added":     addedImap,
		})
	})

	mux.HandleFunc("/notify/owner", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST required"})
			return
		}
		if !VerifyLocalToken(dataDir, r.Host, r.Header.Get("X-GA-Token")) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized local token"})
			return
		}
		var req struct {
			Text    string           `json:"text"`
			Buttons [][]NotifyButton `json:"buttons,omitempty"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		if strings.TrimSpace(req.Text) == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "empty text"})
			return
		}
		if ownerNotify == nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "owner notifier not configured"})
			return
		}
		if err := ownerNotify(strings.TrimSpace(req.Text), req.Buttons); err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"notified_owner": true})
	})

	mux.HandleFunc("/deliver/file", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST required"})
			return
		}
		if !VerifyLocalToken(dataDir, r.Host, r.Header.Get("X-GA-Token")) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized local token"})
			return
		}
		var req struct {
			AbsPath string `json:"abs_path"`
			Caption string `json:"caption"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		if strings.TrimSpace(req.AbsPath) == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "abs_path required"})
			return
		}
		if ownerDeliverFile == nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "file deliverer not configured"})
			return
		}
		if err := ownerDeliverFile(strings.TrimSpace(req.AbsPath), req.Caption); err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"delivered": true})
	})

	return &mux
}
