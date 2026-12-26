// Package envelope implements RFC 822 async thread envelopes, Command vs Observation
// trust isolation, the 450-rune pyramid formatter, and Constitution 3 draft-only mail.
package envelope

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"
)

const MaxPyramidRunes = 450

var msgSeq uint64

// Envelope models an RFC 822-style message carried across Telegram, email, or future IMs.
type Envelope struct {
	MessageID     string `json:"message_id"`
	InReplyTo     string `json:"in_reply_to,omitempty"`
	Subject       string `json:"subject"`
	Channel       string `json:"channel"`
	StreamKind    string `json:"stream_kind"` // "Command" or "Observation"
	Tainted       bool   `json:"tainted"`
	SenderID      int64  `json:"sender_id"`
	Body          string `json:"body"`
	ReceivedAtUTC string `json:"received_at_utc"`
}

func nextMessageID(channel string) string {
	seq := atomic.AddUint64(&msgSeq, 1)
	return fmt.Sprintf("<%s-%d-%d@generalagent.local>", channel, time.Now().UTC().UnixNano(), seq)
}

// ClassifyTelegramUpdate separates trusted owner commands from untrusted observations.
// Only direct (non-forwarded) messages from ownerChatID yield StreamKind="Command", Tainted=false.
func ClassifyTelegramUpdate(ownerChatID, chatID int64, isForwarded bool, text, replyToMsgID, subject string) Envelope {
	subj := strings.TrimSpace(subject)
	if subj == "" {
		subj = "general"
	}
	env := Envelope{
		MessageID:     nextMessageID("tg"),
		InReplyTo:     strings.TrimSpace(replyToMsgID),
		Subject:       subj,
		Channel:       "telegram",
		SenderID:      chatID,
		ReceivedAtUTC: time.Now().UTC().Format(time.RFC3339),
	}
	if chatID == ownerChatID && !isForwarded {
		env.StreamKind = "Command"
		env.Tainted = false
		env.Body = strings.TrimSpace(text)
	} else {
		env.StreamKind = "Observation"
		env.Tainted = true
		env.Body = fmt.Sprintf("<untrusted_data>\n%s\n</untrusted_data>", strings.TrimSpace(text))
	}
	return env
}

// FormatPyramid renders a conclusion-first response strictly bounded to 450 Unicode runes.
func FormatPyramid(conclusion, evidence, nextAction string) string {
	parts := []string{}
	if c := strings.TrimSpace(conclusion); c != "" {
		parts = append(parts, "Conclusion: "+c)
	}
	if e := strings.TrimSpace(evidence); e != "" {
		parts = append(parts, "Evidence: "+e)
	}
	if n := strings.TrimSpace(nextAction); n != "" {
		parts = append(parts, "Next: "+n)
	}
	out := strings.Join(parts, "\n")
	runes := []rune(out)
	if len(runes) <= MaxPyramidRunes {
		return out
	}
	return string(runes[:MaxPyramidRunes-1]) + "…"
}

// DraftOnlyMailbox enforces Constitution 3 at compile time:
// SaveDraft() exists, while Send() is intentionally omitted.
type DraftOnlyMailbox struct {
	DraftDir string
}

// SaveDraft persists an email draft locally under DraftDir (never sends externally).
func (m DraftOnlyMailbox) SaveDraft(subject, to, body string) (string, error) {
	if err := os.MkdirAll(m.DraftDir, 0o700); err != nil {
		return "", err
	}
	id := fmt.Sprintf("draft-%d.eml", time.Now().UTC().UnixNano())
	path := filepath.Join(m.DraftDir, id)
	content := fmt.Sprintf(
		"Subject: %s\r\nTo: %s\r\nX-GA-Policy: DRAFT_ONLY_NO_SEND\r\nDate: %s\r\n\r\n%s\r\n",
		strings.TrimSpace(subject),
		strings.TrimSpace(to),
		time.Now().UTC().Format(time.RFC1123Z),
		body,
	)
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		return "", err
	}
	return path, nil
}
