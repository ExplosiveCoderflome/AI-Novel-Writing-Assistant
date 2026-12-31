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
	"mime/multipart"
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
	ObserverAddr    string // e.g., "127.0.0.1:18792"
	DataDir         string
	PollTimeoutSecs int
}

// Update models a single Telegram getUpdates event payload.
type Update struct {
	UpdateID      int64          `json:"update_id"`
	Message       *Message       `json:"message,omitempty"`
	CallbackQuery *CallbackQuery `json:"callback_query,omitempty"`
}

// User identifies a Telegram sender.
type User struct {
	ID int64 `json:"id"`
}

// CallbackQuery represents a tap on an inline keyboard button.
type CallbackQuery struct {
	ID      string   `json:"id"`
	From    User     `json:"from"`
	Message *Message `json:"message,omitempty"`
	Data    string   `json:"data"`
}

// InlineButton represents a single Telegram inline keyboard button.
type InlineButton struct {
	Text         string `json:"text"`
	CallbackData string `json:"callback_data"`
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
	return c.SendToOwnerWithButtons(chatID, replyToID, text, nil)
}

// SendToOwnerWithButtons sends an owner-only message with optional inline keyboard buttons.
func (c *Client) SendToOwnerWithButtons(chatID, replyToID int64, text string, rows [][]InlineButton) error {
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
	if len(rows) > 0 {
		payload["reply_markup"] = map[string]any{"inline_keyboard": rows}
	}
	return c.postTelegram("sendMessage", payload)
}

// AnswerCallbackQuery stops the button spinner on Telegram after handling an owner tap.
func (c *Client) AnswerCallbackQuery(callbackID, text string) error {
	return c.postTelegram("answerCallbackQuery", map[string]any{
		"callback_query_id": callbackID,
		"text":              text,
	})
}

// EditOwnerMessageText updates a previously sent owner card and removes inline buttons.
func (c *Client) EditOwnerMessageText(chatID, messageID int64, newText string) error {
	if chatID != c.cfg.OwnerChatID {
		return ErrThirdPartySendBlocked
	}
	return c.postTelegram("editMessageText", map[string]any{
		"chat_id":    chatID,
		"message_id": messageID,
		"text":       newText,
	})
}

// SendDocumentToOwner uploads a DLP-cleared local artifact to the owner (Constitution 3).
func (c *Client) SendDocumentToOwner(chatID int64, filePath, caption string) error {
	if chatID != c.cfg.OwnerChatID {
		return ErrThirdPartySendBlocked
	}
	info, err := os.Stat(filePath)
	if err != nil {
		return err
	}
	const maxDocBytes = 10 * 1024 * 1024
	if info.IsDir() || info.Size() == 0 || info.Size() > maxDocBytes {
		return fmt.Errorf("document size %d out of bounds (1..=%d)", info.Size(), maxDocBytes)
	}
	f, err := os.Open(filePath)
	if err != nil {
		return err
	}
	defer f.Close()

	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	_ = mw.WriteField("chat_id", fmt.Sprintf("%d", chatID))
	if strings.TrimSpace(caption) != "" {
		_ = mw.WriteField("caption", truncateRunes(caption, 900))
	}
	part, err := mw.CreateFormFile("document", filepath.Base(filePath))
	if err != nil {
		return err
	}
	if _, err := io.Copy(part, f); err != nil {
		return err
	}
	if err := mw.Close(); err != nil {
		return err
	}
	req, err := http.NewRequest(http.MethodPost, c.botURL("sendDocument"), &buf)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		body, _ := io.ReadAll(resp.Body)
		return fmt.Errorf("telegram sendDocument status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

func (c *Client) postTelegram(method string, payload map[string]any) error {
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	resp, err := c.httpClient.Post(c.botURL(method), "application/json", bytes.NewReader(raw))
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		body, _ := io.ReadAll(resp.Body)
		return fmt.Errorf("telegram %s status %d: %s", method, resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

// HandleUpdate classifies trust, handles 1-tap inline button callbacks, sends <1s Ack to owner,
// routes commands/plain replies, and replies with a <=450-rune pyramid summary.
func (c *Client) HandleUpdate(u Update) (float64, envelope.Envelope, error) {
	if u.CallbackQuery != nil {
		return c.handleCallbackQuery(u.CallbackQuery)
	}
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
	ackMs := 0.0
	if !isInstantLookupText(env.Body) {
		ack := fmt.Sprintf("Ack [%s] queued | Subject: %s", env.MessageID, env.Subject)
		if err := c.SendToOwner(msg.Chat.ID, msg.MessageID, ack); err != nil {
			return 0, env, err
		}
		ackMs = float64(time.Since(t0).Microseconds()) / 1000.0
	}

	reply, buttons, routeErr := c.routeOwnerCommandWithButtons(env)
	maxRunes := envelope.MaxPyramidRunes
	if len(buttons) > 0 || isInstantLookupText(env.Body) {
		maxRunes = 1600
	}
	if len([]rune(reply)) > maxRunes {
		reply = truncateRunes(reply, maxRunes)
	}
	var sendErr error
	if len(buttons) > 0 {
		sendErr = c.SendToOwnerWithButtons(msg.Chat.ID, msg.MessageID, reply, buttons)
	} else {
		sendErr = c.SendToOwner(msg.Chat.ID, msg.MessageID, reply)
	}
	if sendErr != nil {
		return ackMs, env, sendErr
	}
	return ackMs, env, routeErr
}

func isInstantLookupText(raw string) bool {
	t := strings.TrimSpace(raw)
	switch t {
	case "看邮件", "查邮件", "最近邮件", "邮箱", "所有邮件",
		"条件反射", "反射列表", "已编译技能", "专家列表", "认知专家",
		"功能列表", "定时任务", "任务进度", "任务列表", "多步任务", "查进度",
		"常用配方", "配方列表", "白盒审计", "代码安全体检":
		return true
	}
	lc := strings.ToLower(strings.Split(t, " ")[0])
	if idx := strings.Index(lc, "@"); idx >= 0 {
		lc = lc[:idx]
	}
	switch lc {
	case "/mail", "/reflex", "/reflexes", "/expert", "/experts",
		"/jobs", "/features", "/missions", "/recipe", "/recipes", "/audit", "/help", "/start":
		return true
	}
	return false
}

func (c *Client) daemonBaseURL() string {
	addr := strings.TrimSpace(c.cfg.DaemonAddr)
	if addr == "" {
		return ""
	}
	if strings.HasPrefix(addr, "http://") || strings.HasPrefix(addr, "https://") {
		return strings.TrimRight(addr, "/")
	}
	return "http://" + strings.TrimRight(addr, "/")
}

func (c *Client) controlToken() string {
	if strings.TrimSpace(c.cfg.DataDir) == "" {
		return ""
	}
	raw, err := os.ReadFile(filepath.Join(c.cfg.DataDir, "control.token"))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(raw))
}

func (c *Client) daemonGet(path string, timeout time.Duration) ([]byte, error) {
	base := c.daemonBaseURL()
	if base == "" {
		return nil, errors.New("daemon_addr not configured")
	}
	cli := &http.Client{Timeout: timeout}
	req, err := http.NewRequest(http.MethodGet, base+path, nil)
	if err != nil {
		return nil, err
	}
	if tok := c.controlToken(); tok != "" {
		req.Header.Set("X-GA-Token", tok)
	}
	resp, err := cli.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("daemon GET %s status %d: %s", path, resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return body, nil
}

func (c *Client) daemonPost(path string, payload any, timeout time.Duration) ([]byte, error) {
	base := c.daemonBaseURL()
	if base == "" {
		return nil, errors.New("daemon_addr not configured")
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	cli := &http.Client{Timeout: timeout}
	req, err := http.NewRequest(http.MethodPost, base+path, bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	if tok := c.controlToken(); tok != "" {
		req.Header.Set("X-GA-Token", tok)
	}
	resp, err := cli.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("daemon POST %s status %d: %s", path, resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return body, nil
}

func (c *Client) routeOwnerCommand(env envelope.Envelope) (string, error) {
	reply, _, err := c.routeOwnerCommandWithButtons(env)
	return reply, err
}

func (c *Client) routeOwnerCommandWithButtons(env envelope.Envelope) (string, [][]InlineButton, error) {
	text := strings.TrimSpace(env.Body)
	fields := strings.Fields(text)
	cmd := ""
	if len(fields) > 0 && strings.HasPrefix(fields[0], "/") {
		cmd = strings.ToLower(strings.Split(fields[0], "@")[0])
	}

	if reply, handled, err := c.handleV11Command(cmd, text, fields); handled {
		return reply, nil, err
	}
	if reply, handled, err := c.handleMissionCommand(cmd, text, fields); handled {
		return reply, nil, err
	}
	if reply, handled, err := c.handleReflexCommand(cmd, text, fields); handled {
		return reply, nil, err
	}
	if reply, btns, handled, err := c.handleMailCommand(cmd, text, fields); handled {
		return reply, btns, err
	}
	if cmd == "" {
		if text == "安全体检" || text == "安全状态" {
			reply, _, err := c.formatSecurityStatus()
			return reply, nil, err
		}
		if reply, handled, err := c.tryPlainFeatureLookup(text); handled {
			return reply, nil, err
		}
		if reply, handled, err := c.tryPlainJobLookup(text); handled {
			return reply, nil, err
		}
		if reply, handled, err := c.tryPlainBrainLookup(text); handled {
			return reply, nil, err
		}
		if reply, handled, err := c.tryPlainMissionLookup(text); handled {
			return reply, nil, err
		}
		if reply, handled, err := c.tryPlainReflexLookup(text); handled {
			return reply, nil, err
		}
		if reply, btns, handled, err := c.tryPlainMailLookup(text); handled {
			return reply, btns, err
		}
		if reply, handled, err := c.tryPlainGateDecision(text, env.InReplyTo); handled {
			return reply, nil, err
		}
		if reply, btns, handled, err := c.tryNaturalMissionDispatch(text); handled {
			return reply, btns, err
		}
	}

	reply, err := c.routeStandardOwnerCommand(cmd, text, fields, env)
	return reply, nil, err
}

func (c *Client) routeStandardOwnerCommand(cmd, text string, fields []string, env envelope.Envelope) (string, error) {
	switch cmd {
	case "/start", "/help":
		return "GeneralAgent Always-On v2.1.0 在线。\n" +
			"直接说人话优先走毫秒级条件反射（0 Token），拿不准自动切回本地大模型。\n" +
			"条件反射与专家：/reflex | /compile <配方> | /heal <反射> | /expert [专家ID 内容]\n" +
			"邮件助理：/mail [all]（或「看邮件」） | /draft <邮箱|#编号> <要点>（只写草稿绝不发送）\n" +
			"多步任务：/do [@工作区] [hermes|agy] <任务> | /missions [id] | /cancel <id>\n" +
			"配方与定时：/recipe | /run <配方名> | /schedule <配方名> [daily|weekly|12h] | /unschedule <配方名>\n" +
			"速查：/features（功能列表） | /jobs（定时任务） | /brain（大脑状态 / 待审提案）\n" +
			"系统：/status | /security | /gpu | /rsi | /steer <指令> | /halt | /resume\n" +
			"记忆与备份：/profile | /remember | /recall | /backup | /social | /brief", nil
	case "/status":
		stRaw, err := c.daemonGet("/status", 3*time.Second)
		if err != nil {
			return envelope.FormatPyramid("Daemon unreachable", err.Error(), "Check ga-daemon"), err
		}
		var st struct {
			Halted       bool    `json:"halted"`
			UptimeSecs   float64 `json:"uptime_secs"`
			QueuedSteers int     `json:"queued_steers"`
			Version      string  `json:"version"`
		}
		if err := json.Unmarshal(stRaw, &st); err != nil {
			return envelope.FormatPyramid("Invalid status payload", err.Error(), "Check ga-daemon"), err
		}
		state := "RUNNING"
		if st.Halted {
			state = "HALTED"
		}
		gpuLine := ""
		if gRaw, gErr := c.daemonGet("/gpu", 3*time.Second); gErr == nil {
			var g struct {
				UsedMiB  uint64 `json:"used_mib"`
				TotalMiB uint64 `json:"total_mib"`
				UtilPct  uint64 `json:"utilization_pct"`
			}
			if json.Unmarshal(gRaw, &g) == nil && g.TotalMiB > 0 {
				gpuLine = fmt.Sprintf(" | GPU=%d/%d MiB (%d%%)", g.UsedMiB, g.TotalMiB, g.UtilPct)
			}
		}
		return fmt.Sprintf("GeneralAgent v%s · %s\nUptime=%.0fs | Steers=%d%s", st.Version, state, st.UptimeSecs, st.QueuedSteers, gpuLine), nil
	case "/gpu":
		gRaw, err := c.daemonGet("/gpu", 3*time.Second)
		if err != nil {
			return envelope.FormatPyramid("GPU probe failed", err.Error(), "Check nvidia-smi"), err
		}
		var g struct {
			Name     string `json:"name"`
			UsedMiB  uint64 `json:"used_mib"`
			TotalMiB uint64 `json:"total_mib"`
			UtilPct  uint64 `json:"utilization_pct"`
			Within   bool   `json:"within_22gb_cap"`
		}
		if err := json.Unmarshal(gRaw, &g); err != nil {
			return envelope.FormatPyramid("Invalid GPU payload", err.Error(), "Check ga-daemon"), err
		}
		return fmt.Sprintf("%s\nVRAM: %d / %d MiB (util=%d%%, cap_ok=%v)", g.Name, g.UsedMiB, g.TotalMiB, g.UtilPct, g.Within), nil
	case "/rsi":
		rRaw, err := c.daemonGet("/rsi", 3*time.Second)
		if err != nil {
			return envelope.FormatPyramid("RSI report failed", err.Error(), "Check ga-daemon"), err
		}
		var r struct {
			Promoted int    `json:"promoted_count"`
			Refuted  int    `json:"refuted_count"`
			NextSlot string `json:"next_slot"`
		}
		if err := json.Unmarshal(rRaw, &r); err != nil {
			return envelope.FormatPyramid("Invalid RSI payload", err.Error(), "Check ga-daemon"), err
		}
		return fmt.Sprintf("RSI Flywheel\nPromoted=%d | Refuted=%d | Next=%s", r.Promoted, r.Refuted, r.NextSlot), nil
	case "/halt":
		if _, err := c.daemonPost("/halt", map[string]any{}, 3*time.Second); err != nil {
			return envelope.FormatPyramid("Halt failed", err.Error(), "Use ga-cli halt locally"), err
		}
		return "HALT_OK · 已触发 P0 紧急暂停，发送 /resume 恢复。", nil
	case "/resume":
		if _, err := c.daemonPost("/resume", map[string]any{}, 3*time.Second); err != nil {
			return envelope.FormatPyramid("Resume failed", err.Error(), "Check ga-daemon"), err
		}
		return "RESUMED · ga-daemon 已恢复运行。", nil
	case "/steer":
		body := strings.TrimSpace(strings.TrimPrefix(text, fields[0]))
		if body == "" {
			return "用法：/steer <转向指令>", nil
		}
		if _, err := c.daemonPost("/steer", map[string]string{"message": body}, 3*time.Second); err != nil {
			return envelope.FormatPyramid("Steer failed", err.Error(), "Check ga-daemon"), err
		}
		if env.InReplyTo != "" {
			return fmt.Sprintf("Steer 已入队（%s）：%s", env.InReplyTo, truncateRunes(body, 180)), nil
		}
		return fmt.Sprintf("Steer 已入队：%s", truncateRunes(body, 220)), nil
	default:
		// Route natural-language chat through Lane B privacy relay -> live agy.EXE brain -> local restore.
		threadID := "tg-owner-main"
		if env.InReplyTo != "" {
			threadID = env.InReplyTo
		}
		raw, err := c.daemonPost("/relay", map[string]any{
			"prompt":           text,
			"thread_id":        threadID,
			"require_presidio": true,
			"presidio_url":     "http://127.0.0.1:18791",
		}, 180*time.Second)
		if err != nil {
			return envelope.FormatPyramid("Lane B brain unavailable", err.Error(), "Check presidio-worker & ga-daemon"), err
		}
		var out struct {
			RestoredReply string `json:"restored_reply"`
		}
		if err := json.Unmarshal(raw, &out); err != nil {
			return envelope.FormatPyramid("Invalid relay response", err.Error(), "Check ga-daemon"), err
		}
		reply := strings.TrimSpace(out.RestoredReply)
		if reply == "" {
			return "大脑已响应，但未返回文本内容。", nil
		}
		return reply, nil
	}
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
		url := fmt.Sprintf("%s?offset=%d&timeout=%d&allowed_updates=%%5B%%22message%%22%%2C%%22callback_query%%22%%5D", c.botURL("getUpdates"), offset, c.cfg.PollTimeoutSecs)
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
			// Dispatch concurrently so /halt or /status never blocks behind an active /relay turn.
			go func(upd Update) {
				if _, _, err := c.HandleUpdate(upd); err != nil && !errors.Is(err, ErrUnauthorizedSender) {
					log.Printf("telegram handle update %d failed: %v", upd.UpdateID, err)
				}
			}(u)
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
