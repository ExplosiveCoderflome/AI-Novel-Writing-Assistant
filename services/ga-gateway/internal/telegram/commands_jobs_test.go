package telegram

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

func TestJobsCommandAndPlainChineseLookup(t *testing.T) {
	var mu sync.Mutex
	var hitURLs []string
	var sent []string

	mockDaemon := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		hitURLs = append(hitURLs, r.URL.RequestURI())
		mu.Unlock()
		switch r.URL.Path {
		case "/jobs":
			q := r.URL.Query().Get("q")
			if strings.Contains(q, "备份") {
				_, _ = w.Write([]byte(`{"scheduled_count":1,"loops_count":0,"scheduled_jobs":[{"id":"daily-cold-backup","title_zh":"Google Drive 加密冷备份","cadence_human":"每天","last_status":"backup_ok","latest_run":{"summary":"已加密备份 6 个文件"}}],"background_loops":[]}`))
				return
			}
			if strings.Contains(q, "daily-supply-chain-guard") {
				_, _ = w.Write([]byte(`{"scheduled_count":1,"loops_count":0,"scheduled_jobs":[{"id":"daily-supply-chain-guard","title_zh":"开源依赖与插件供应链体检","cadence_human":"每天","last_status":"ok","latest_run":{"summary":"审计 278 包"}}],"background_loops":[]}`))
				return
			}
			_, _ = w.Write([]byte(`{"scheduled_count":1,"loops_count":1,"scheduled_jobs":[{"id":"daily-cold-backup","title_zh":"Google Drive 加密冷备份","cadence_human":"每天","last_status":"backup_ok","latest_run":{"summary":"已加密备份 6 个文件"}}],"background_loops":[{"id":"loop-aegis-clipboard","process":"ga-daemon.exe","title_zh":"剪贴板防偷窥守卫","cadence_human":"每 3 秒","status":"running","live_result_zh":"守护中 | 阈值 60s"}]}`))
		case "/jobs/detail":
			id := r.URL.Query().Get("id")
			if id == "daily-cold-backup" {
				_, _ = w.Write([]byte(`{"kind_type":"scheduled","id":"daily-cold-backup","title_zh":"Google Drive 加密冷备份","cadence_human":"每天","last_status":"backup_ok","what_it_runs_zh":"zstd 压缩并 AES-256-GCM 加密上传 Google Drive。","script_or_module":"crates/ga-daemon/src/backup.rs","runs":[{"started_at":"2026-12-29T03:34:08Z","duration_ms":120,"trigger_source":"scheduled","status":"backup_ok","summary":"已加密备份 6 个文件","result":{"file_count":6}}]}`))
				return
			}
			_, _ = w.Write([]byte(`{"kind_type":"scheduled","id":"daily-supply-chain-guard","title_zh":"开源依赖与插件供应链体检","cadence_human":"每天","last_status":"ok","what_it_runs_zh":"对照 OSV.dev 审计 Rust/Go/Python 依赖包。","script_or_module":"scripts/ga_supply_chain_guard.py","runs":[{"started_at":"2026-12-29T09:00:00Z","duration_ms":3400,"trigger_source":"scheduled","status":"ok","summary":"审计依赖包 278 个：恶意包 0，CVE 1。","result":{"packages_audited":278}}]}`))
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

	for _, text := range []string{"/jobs", "/jobs 备份", "定时任务", "查任务 daily-supply-chain-guard"} {
		if _, _, err := cli.HandleUpdate(Update{
			UpdateID: 30,
			Message:  &Message{MessageID: 40, Chat: Chat{ID: 42}, Text: text},
		}); err != nil {
			t.Fatalf("command %q failed: %v", text, err)
		}
	}

	mu.Lock()
	defer mu.Unlock()
	if len(hitURLs) < 6 {
		t.Fatalf("expected /jobs and /jobs/detail hits, got %+v", hitURLs)
	}
	joined := strings.Join(sent, "\n---\n")
	for _, want := range []string{
		"周期性任务总览",
		"剪贴板防偷窥守卫",
		"具体运行内容：zstd 压缩并 AES-256-GCM 加密上传 Google Drive。",
		"已加密备份 6 个文件",
		"对照 OSV.dev 审计 Rust/Go/Python 依赖包。",
		"审计依赖包 278 个",
	} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing %q in replies:\n%s", want, joined)
		}
	}
}
