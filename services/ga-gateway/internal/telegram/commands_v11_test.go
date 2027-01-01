package telegram

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func TestV11CommandsAndOwnerOnlyFlow(t *testing.T) {
	var mu sync.Mutex
	var hitPaths []string
	var sent []string

	mockDaemon := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		hitPaths = append(hitPaths, r.Method+" "+r.URL.Path)
		mu.Unlock()
		switch r.URL.Path {
		case "/memory/remember":
			_, _ = w.Write([]byte(`{"saved":true}`))
		case "/memory/recall":
			_, _ = w.Write([]byte(`{"lessons":[{"domain":"aws","title":"S3 outside VPC"}],"kb_hits":[{"category":"Agents","title":"Harness Notes"}]}`))
		case "/autonomy/decide":
			_, _ = w.Write([]byte(`{"resolved":true}`))
		case "/backup/run":
			_, _ = w.Write([]byte(`{"file_count":4,"encrypted_bytes":1024,"archive_path":"G:\\backup.gabak"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer mockDaemon.Close()

	const obsToken = "tg-test-local-token"
	var obsGotToken string
	mockObs := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		obsGotToken = r.Header.Get("X-GA-Token")
		mu.Unlock()
		if obsGotToken != obsToken {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"missing token"}`))
			return
		}
		_, _ = w.Write([]byte(`{"digest":"Brief: 1 item"}`))
	}))
	defer mockObs.Close()

	mockTG := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		if txt, ok := body["text"].(string); ok {
			sent = append(sent, txt)
		}
		mu.Unlock()
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer mockTG.Close()

	dataDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dataDir, "control.token"), []byte(obsToken), 0o600); err != nil {
		t.Fatalf("write control.token: %v", err)
	}

	cli := NewClient(Config{
		BotToken:     "tok",
		OwnerChatID:  42,
		APIBaseURL:   mockTG.URL,
		DaemonAddr:   mockDaemon.URL,
		ObserverAddr: mockObs.URL,
		DataDir:      dataDir,
	})

	for _, text := range []string{
		"/remember chat_style=concise",
		"/recall harness",
		"/approve gate-abc looks good",
		"/backup",
		"/brief",
	} {
		if _, _, err := cli.HandleUpdate(Update{
			UpdateID: 1,
			Message:  &Message{MessageID: 1, Chat: Chat{ID: 42}, Text: text},
		}); err != nil {
			t.Fatalf("command %q failed: %v", text, err)
		}
	}

	mu.Lock()
	defer mu.Unlock()
	if obsGotToken != obsToken {
		t.Fatalf("expected observer GET /brief to carry X-GA-Token %q, got %q", obsToken, obsGotToken)
	}
	joined := strings.Join(sent, "\n---\n")
	for _, expect := range []string{"Harness Notes", "gate-abc -> approved", "VaultExcluded=true", "Brief: 1 item"} {
		if !strings.Contains(joined, expect) {
			t.Fatalf("missing %q in replies:\n%s", expect, joined)
		}
	}
}

func TestCallbackQueryAndPlainReplyApproval(t *testing.T) {
	var mu sync.Mutex
	var tgMethods []string
	var decided []string
	var kbVotes []string

	mockDaemon := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/autonomy":
			_, _ = w.Write([]byte(`{"pending_gates":[{"id":"gate-one","title":"B 机离线"}]}`))
		case "/autonomy/decide":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			decided = append(decided, body["gate_id"].(string)+":"+body["decision"].(string))
			mu.Unlock()
			_, _ = w.Write([]byte(`{"resolved":true}`))
		case "/kb/feedback":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			kbVotes = append(kbVotes, body["item_id"].(string)+":"+body["vote"].(string))
			mu.Unlock()
			_, _ = w.Write([]byte(`{"saved":true}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer mockDaemon.Close()

	mockTG := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		parts := strings.Split(r.URL.Path, "/")
		mu.Lock()
		tgMethods = append(tgMethods, parts[len(parts)-1])
		mu.Unlock()
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer mockTG.Close()

	cli := NewClient(Config{
		BotToken:    "tok",
		OwnerChatID: 42,
		APIBaseURL:  mockTG.URL,
		DaemonAddr:  mockDaemon.URL,
		DataDir:     t.TempDir(),
	})

	// 1. Non-owner callback must be blocked (Constitution 3).
	if _, _, err := cli.HandleUpdate(Update{
		UpdateID: 1,
		CallbackQuery: &CallbackQuery{
			ID:      "cb-bad",
			From:    User{ID: 999},
			Message: &Message{MessageID: 10, Chat: Chat{ID: 999}, Text: "Card"},
			Data:    "gate:approve:gate-one",
		},
	}); err == nil {
		t.Fatalf("expected non-owner callback to be blocked")
	}

	// 2. Owner 1-tap callback approves gate, answers spinner, and edits message text.
	if _, _, err := cli.HandleUpdate(Update{
		UpdateID: 2,
		CallbackQuery: &CallbackQuery{
			ID:      "cb-ok",
			From:    User{ID: 42},
			Message: &Message{MessageID: 10, Chat: Chat{ID: 42}, Text: "【需要你确认】B 机离线"},
			Data:    "gate:approve:gate-one",
		},
	}); err != nil {
		t.Fatalf("owner callback failed: %v", err)
	}
	if _, _, err := cli.HandleUpdate(Update{
		UpdateID: 4,
		CallbackQuery: &CallbackQuery{
			ID:      "cb-opt",
			From:    User{ID: 42},
			Message: &Message{MessageID: 12, Chat: Chat{ID: 42}, Text: "【需要你确认】S3 决策"},
			Data:    "gate:opt:gate-two:A",
		},
	}); err != nil {
		t.Fatalf("owner opt callback failed: %v", err)
	}
	if _, _, err := cli.HandleUpdate(Update{
		UpdateID: 5,
		CallbackQuery: &CallbackQuery{
			ID:      "cb-opt-rem",
			From:    User{ID: 42},
			Message: &Message{MessageID: 13, Chat: Chat{ID: 42}, Text: "【需要你确认】S1 偏好"},
			Data:    "gate:opt_remember:gate-three:B",
		},
	}); err != nil {
		t.Fatalf("owner opt_remember callback failed: %v", err)
	}
	if _, _, err := cli.HandleUpdate(Update{
		UpdateID: 3,
		CallbackQuery: &CallbackQuery{
			ID:      "cb-kb",
			From:    User{ID: 42},
			Message: &Message{MessageID: 11, Chat: Chat{ID: 42}, Text: "每日精选"},
			Data:    "kb:up:batch-123",
		},
	}); err != nil {
		t.Fatalf("kb callback failed: %v", err)
	}
	mu.Lock()
	if len(kbVotes) != 1 || kbVotes[0] != "batch-123:up" {
		mu.Unlock()
		t.Fatalf("expected kb vote batch-123:up, got %v", kbVotes)
	}
	mu.Unlock()

	// 3. Owner demo:ack callback updates the demo card in place without touching gates.
	if _, _, err := cli.HandleUpdate(Update{
		UpdateID: 3,
		CallbackQuery: &CallbackQuery{
			ID:      "cb-demo",
			From:    User{ID: 42},
			Message: &Message{MessageID: 12, Chat: Chat{ID: 42}, Text: "[已升级为新版确认卡片]"},
			Data:    "demo:ack",
		},
	}); err != nil {
		t.Fatalf("demo:ack callback failed: %v", err)
	}

	// 4. Plain-text "同意" resolves single pending gate without hex ID.
	if _, _, err := cli.HandleUpdate(Update{
		UpdateID: 4,
		Message:  &Message{MessageID: 11, Chat: Chat{ID: 42}, Text: "同意"},
	}); err != nil {
		t.Fatalf("plain-text reply approval failed: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(decided) != 4 || decided[0] != "gate-one:approved" || decided[1] != "gate-two:opt:A" || decided[2] != "gate-three:opt_remember:B" || decided[3] != "gate-one:approved" {
		t.Fatalf("unexpected decided calls: %+v", decided)
	}
	joinedMethods := strings.Join(tgMethods, ",")
	if !strings.Contains(joinedMethods, "answerCallbackQuery") || !strings.Contains(joinedMethods, "editMessageText") {
		t.Fatalf("expected answerCallbackQuery and editMessageText, got %s", joinedMethods)
	}
}

func TestSecurityCallbacksAndCommand(t *testing.T) {
	var mu sync.Mutex
	var actions []string
	var sent []string

	mockDaemon := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/security/status":
			_, _ = w.Write([]byte(`{"response_mode":"graded","clipboard_guard_enabled":true,"clipboard_active_now":true,"clipboard_clear_after_secs":60,"canaries_armed":5,"open_alerts_count":1,"supply_chain":{"packages_audited":210,"malicious_count":0,"cve_count":3,"skills_audited":45},"posture":{"score":76,"defender_enabled":true,"firewall_all_enabled":true,"confirmed_incidents":[],"hardening_recommendations":["Review firewall rule Ollama 11434"]}}`))
		case "/security/action":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			actions = append(actions, body["action"].(string)+":"+body["alert_id"].(string))
			mu.Unlock()
			_, _ = w.Write([]byte(`{"ok":true}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer mockDaemon.Close()

	mockTG := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		if txt, ok := body["text"].(string); ok {
			sent = append(sent, txt)
		}
		mu.Unlock()
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer mockTG.Close()

	cli := NewClient(Config{
		BotToken:    "tok",
		OwnerChatID: 42,
		APIBaseURL:  mockTG.URL,
		DaemonAddr:  mockDaemon.URL,
		DataDir:     t.TempDir(),
	})

	if _, _, err := cli.HandleUpdate(Update{
		UpdateID: 10,
		Message:  &Message{MessageID: 20, Chat: Chat{ID: 42}, Text: "/security"},
	}); err != nil {
		t.Fatalf("/security failed: %v", err)
	}
	for _, cb := range []string{
		"sec:suspend:5555:sec-abcd1234",
		"sec:resume:5555:sec-abcd1234",
		"sec:allow:sec-abcd1234",
		"sec:dismiss:sec-abcd1234",
	} {
		if _, _, err := cli.HandleUpdate(Update{
			UpdateID: 11,
			CallbackQuery: &CallbackQuery{
				ID:      "cb-sec",
				From:    User{ID: 42},
				Message: &Message{MessageID: 21, Chat: Chat{ID: 42}, Text: "Aegis 告警"},
				Data:    cb,
			},
		}); err != nil {
			t.Fatalf("callback %q failed: %v", cb, err)
		}
	}

	mu.Lock()
	defer mu.Unlock()
	if len(actions) != 4 || actions[0] != "suspend:sec-abcd1234" || actions[1] != "resume:sec-abcd1234" || actions[2] != "allowlist:sec-abcd1234" || actions[3] != "dismiss:sec-abcd1234" {
		t.Fatalf("unexpected security actions: %+v", actions)
	}
	if !strings.Contains(strings.Join(sent, "\n"), "评分 76/100") {
		t.Fatalf("expected /security summary in %+v", sent)
	}
}

func TestFeaturesCommandAndPlainChineseLookup(t *testing.T) {
	var mu sync.Mutex
	var hitURLs []string
	var sent []string

	mockDaemon := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		hitURLs = append(hitURLs, r.URL.RequestURI())
		mu.Unlock()
		if r.URL.Path != "/features" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		q := r.URL.Query().Get("q")
		if strings.Contains(q, "备份") {
			_, _ = w.Write([]byte(`{"version":"v1.5.6","total_features":27,"categories":[{"id":"backup","name":"Backup","name_zh":"安全底线、审计与加密冷备","order":6}],"features":[{"id":"encrypted-cold-backup","category":"backup","status":"active","name":"Encrypted Cold Backup","name_zh":"Google Drive 加密冷备份","summary_zh":"每天自动加密备份到 Google Drive。","how_to_use_zh":"Telegram 发 /backup","triggers":["/backup"]}]}`))
			return
		}
		if strings.Contains(q, "安全") {
			_, _ = w.Write([]byte(`{"version":"v1.5.6","total_features":27,"categories":[{"id":"security","name":"Security","name_zh":"电脑与 AI 安全防护","order":2}],"features":[{"id":"aegis-posture-firewall","category":"security","status":"active","name":"Aegis Audit","name_zh":"电脑安全体检与防火墙加固","summary_zh":"检查 Defender 和防火墙。","how_to_use_zh":"Telegram 发 /security","triggers":["/security"]}]}`))
			return
		}
		_, _ = w.Write([]byte(`{"version":"v1.5.6","total_features":27,"categories":[{"id":"backup","name":"Backup","name_zh":"安全底线、审计与加密冷备","order":6},{"id":"security","name":"Security","name_zh":"电脑与 AI 安全防护","order":2}],"features":[{"id":"aegis-posture-firewall","category":"security","status":"active","name":"Aegis Audit","name_zh":"电脑安全体检与防火墙加固","summary_zh":"检查 Defender 和防火墙。","how_to_use_zh":"Telegram 发 /security","triggers":["/security"]},{"id":"encrypted-cold-backup","category":"backup","status":"active","name":"Encrypted Cold Backup","name_zh":"Google Drive 加密冷备份","summary_zh":"每天自动加密备份到 Google Drive。","how_to_use_zh":"Telegram 发 /backup","triggers":["/backup"]}]}`))
	}))
	defer mockDaemon.Close()

	mockTG := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		if txt, ok := body["text"].(string); ok {
			sent = append(sent, txt)
		}
		mu.Unlock()
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer mockTG.Close()

	cli := NewClient(Config{
		BotToken:    "tok",
		OwnerChatID: 42,
		APIBaseURL:  mockTG.URL,
		DaemonAddr:  mockDaemon.URL,
		DataDir:     t.TempDir(),
	})

	for _, text := range []string{"/features", "/features 备份", "功能列表", "查功能 安全"} {
		if _, _, err := cli.HandleUpdate(Update{
			UpdateID: 20,
			Message:  &Message{MessageID: 30, Chat: Chat{ID: 42}, Text: text},
		}); err != nil {
			t.Fatalf("command %q failed: %v", text, err)
		}
	}

	mu.Lock()
	defer mu.Unlock()
	if len(hitURLs) != 4 {
		t.Fatalf("expected 4 /features calls, got %+v", hitURLs)
	}
	joined := strings.Join(sent, "\n---\n")
	for _, want := range []string{"功能速查（共 27 项）", "Google Drive 加密冷备份", "怎么用：Telegram 发 /backup", "电脑安全体检与防火墙加固", "怎么用：Telegram 发 /security"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing %q in replies:\n%s", want, joined)
		}
	}
}
