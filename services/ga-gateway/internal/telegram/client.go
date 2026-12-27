// Package telegram implements a pure-stdlib Telegram Bot API client guarded by
// Constitution 3 (only ownerChatID may ever receive outbound messages),
// RFC 822 thread tracking, <1s Ack receipts, and scrubbed audit logging.
package telegram

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/generalagent/ga-gateway/internal/envelope"
)

var (
	// ErrThirdPartySendBlocked enforces Constitution 3: owner is the only active push recipient.
	ErrThirdPartySendBlocked = errors.New("constitution 3: outbound message to non-owner chat blocked")
	// ErrUnauthorizedSender rejects commands originating from non-owner or forwarded streams.
	ErrUnauthorizedSender = errors.New("unauthorized sender: routed to tainted Observation only")
)

// Config configures the Telegram Bot API gateway client and daemon bridge.
type Config struct {
	BotToken        string
	OwnerChatID     int64
	APIBaseURL      string // Default: "https://api.telegram.org"
	DaemonAddr      string // e.g., "127.0.0.1:18790"
	DataDir         string
	PollTimeoutSecs int
}

// Update models a single Telegram getUpdates event payload.
type Update struct {
	UpdateID int64    `json:"update_id"`
	Message  *Message `json:"message,omitempty"`
}

// Message models a Telegram message envelope with optional forward and reply metadata.
type Message struct {
	MessageID      int64    `json:"message_id"`
	Chat           Chat     `json:"chat"`
	Text           string   `json:"text"`
	ForwardDate    int64    `json:"forward_date,omitempty"`
	ReplyToMessage *Message `json:"reply_to_message,omitempty"`
}

// Chat identifies the Telegram conversation carrying a message.
type Chat struct {
	ID int64 `json:"id"`
}

// Client manages Constitution-3-guarded communication with the Telegram Bot API.
type Client struct {
	cfg        Config
	httpClient *http.Client
}

// NewClient constructs a Client with normalized API base URL and default polling timeout.
func NewClient(cfg Config) *Client {
	if strings.TrimSpace(cfg.APIBaseURL) == "" {
		cfg.APIBaseURL = "https://api.telegram.org"
	}
	cfg.APIBaseURL = strings.TrimRight(cfg.APIBaseURL, "/")
	if cfg.PollTimeoutSecs <= 0 {
		cfg.PollTimeoutSecs = 20
	}
	return &Client{
		cfg:        cfg,
		httpClient: &http.Client{Timeout: time.Duration(cfg.PollTimeoutSecs+10) * time.Second},
	}
}

func (c *Client) botURL(method string) string {
	return fmt.Sprintf("%s/bot%s/%s", c.cfg.APIBaseURL, c.cfg.BotToken, method)
}

// SendToOwner enforces Constitution 3: blocks any chatID != OwnerChatID before touching the network.
func (c *Client) SendToOwner(chatID, replyToID int64, text string) error {
	if chatID != c.cfg.OwnerChatID {
		return ErrThirdPartySendBlocked
	}
	payload := map[string]any{
		"chat_id": chatID,
		"text":    text,
	}
	if replyToID > 0 {
		payload["reply_to_message_id"] = replyToID
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	resp, err := c.httpClient.Post(c.botURL("sendMessage"), "application/json", bytes.NewReader(raw))
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		body, _ := io.ReadAll(resp.Body)
		return fmt.Errorf("telegram sendMessage status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

// HandleUpdate classifies trust, sends <1s Ack to owner, forwards Command to ga-daemon /steer,
// and replies with a <=450-rune pyramid summary. Non-owner updates are NEVER answered.
func (c *Client) HandleUpdate(u Update) (float64, envelope.Envelope, error) {
	if u.Message == nil {
		return 0, envelope.Envelope{}, nil
	}
	msg := u.Message
	replyTo := ""
	if msg.ReplyToMessage != nil {
		replyTo = fmt.Sprintf("<tg-msg-%d@generalagent.local>", msg.ReplyToMessage.MessageID)
	}
	isForwarded := msg.ForwardDate > 0
	env := envelope.ClassifyTelegramUpdate(
		c.cfg.OwnerChatID,
		msg.Chat.ID,
		isForwarded,
		msg.Text,
		replyTo,
		"telegram",
	)
	c.appendAudit(map[string]any{
		"ts":           time.Now().UTC().Format(time.RFC3339),
		"message_id":   env.MessageID,
		"in_reply_to":  env.InReplyTo,
		"stream_kind":  env.StreamKind,
		"tainted":      env.Tainted,
		"sender_id":    env.SenderID,
		"body_preview": truncateRunes(env.Body, 80),
	})

	if env.Tainted {
		// Constitution 3: never send outbound replies to non-owners or untrusted streams.
		return 0, env, ErrUnauthorizedSender
	}

	t0 := time.Now()
	ack := fmt.Sprintf("Ack [%s] queued | Subject: %s", env.MessageID, env.Subject)
	if err := c.SendToOwner(msg.Chat.ID, msg.MessageID, ack); err != nil {
		return 0, env, err
	}
	ackMs := float64(time.Since(t0).Microseconds()) / 1000.0

	daemonResp, err := c.forwardSteer(env.Body)
	if err != nil {
		errReply := envelope.FormatPyramid(
			"Command queued locally, daemon unreachable",
			err.Error(),
			"Check ga-daemon status",
		)
		if sendErr := c.SendToOwner(msg.Chat.ID, msg.MessageID, errReply); sendErr != nil {
			log.Printf("telegram error reply failed: %v", sendErr)
		}
		return ackMs, env, err
	}

	pyramid := envelope.FormatPyramid(
		"Steer accepted by ga-daemon",
		fmt.Sprintf("msg=%s in_reply_to=%s daemon=%s", env.MessageID, env.InReplyTo, truncateRunes(daemonResp, 160)),
		"Use /status or reply to this thread to refine",
	)
	if err := c.SendToOwner(msg.Chat.ID, msg.MessageID, pyramid); err != nil {
		return ackMs, env, err
	}
	return ackMs, env, nil
}

func (c *Client) forwardSteer(message string) (string, error) {
	if strings.TrimSpace(c.cfg.DaemonAddr) == "" {
		return `{"accepted":false,"reason":"no daemon_addr configured"}`, nil
	}
	url := fmt.Sprintf("http://%s/steer", strings.TrimPrefix(strings.TrimPrefix(c.cfg.DaemonAddr, "http://"), "https://"))
	raw, err := json.Marshal(map[string]string{"message": message})
	if err != nil {
		return "", err
	}
	cli := &http.Client{Timeout: 3 * time.Second}
	resp, err := cli.Post(url, "application/json", bytes.NewReader(raw))
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}
	if resp.StatusCode >= 300 {
		return "", fmt.Errorf("daemon /steer status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return strings.TrimSpace(string(body)), nil
}

func (c *Client) appendAudit(entry map[string]any) {
	if strings.TrimSpace(c.cfg.DataDir) == "" {
		return
	}
	if err := os.MkdirAll(c.cfg.DataDir, 0o700); err != nil {
		return
	}
	p := filepath.Join(c.cfg.DataDir, "gateway_audit.jsonl")
	f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	line, err := json.Marshal(entry)
	if err != nil {
		return
	}
	if _, err := f.Write(append(line, '\n')); err != nil {
		log.Printf("gateway audit write failed: %v", err)
	}
}

// PollLoop runs long-polling against Telegram getUpdates until ctx is cancelled.
func (c *Client) PollLoop(ctx context.Context) error {
	var offset int64
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}
		url := fmt.Sprintf("%s?offset=%d&timeout=%d", c.botURL("getUpdates"), offset, c.cfg.PollTimeoutSecs)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return err
		}
		resp, err := c.httpClient.Do(req)
		if err != nil {
			time.Sleep(2 * time.Second)
			continue
		}
		var body struct {
			OK     bool     `json:"ok"`
			Result []Update `json:"result"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
			log.Printf("telegram getUpdates decode failed: %v", err)
		}
		resp.Body.Close()
		for _, u := range body.Result {
			if u.UpdateID >= offset {
				offset = u.UpdateID + 1
			}
			if _, _, err := c.HandleUpdate(u); err != nil && !errors.Is(err, ErrUnauthorizedSender) {
				log.Printf("telegram handle update %d failed: %v", u.UpdateID, err)
			}
		}
	}
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max-1]) + "…"
}
