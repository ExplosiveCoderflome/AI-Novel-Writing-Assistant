package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/signal"
	"strconv"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/generalagent/ga-gateway/internal/channels"
	"github.com/generalagent/ga-gateway/internal/envelope"
	"github.com/generalagent/ga-gateway/internal/telegram"
)

func main() {
	daemonAddr := flag.String("daemon-addr", "127.0.0.1:18790", "ga-daemon loopback control address")
	dataDir := flag.String("data-dir", ".ga-data", "directory for scrubbed audit logs and mail drafts")
	apiBase := flag.String("api-base", "https://api.telegram.org", "Telegram Bot API base URL")
	observerAddr := flag.String("observer-addr", "", "optional loopback HTTP addr for read-only WA/WeChat/IMAP observer (e.g. 127.0.0.1:18792)")
	selfTest := flag.Bool("self-test", false, "run loopback self-test against live ga-daemon")
	flag.Parse()

	if *selfTest {
		if err := runSelfTest(*daemonAddr, *dataDir); err != nil {
			fmt.Fprintf(os.Stderr, "FAIL: ga-gateway self-test: %v\n", err)
			os.Exit(1)
		}
		return
	}

	token := os.Getenv("GA_TELEGRAM_BOT_TOKEN")
	if token == "" {
		token = os.Getenv("TELEGRAM_BOT_TOKEN")
	}
	ownerStr := os.Getenv("GA_TELEGRAM_OWNER_CHAT_ID")
	ownerID, _ := strconv.ParseInt(ownerStr, 10, 64)
	if token == "" || ownerID == 0 {
		fmt.Println("ga-gateway v0.1.0 ready (set GA_TELEGRAM_BOT_TOKEN and GA_TELEGRAM_OWNER_CHAT_ID to start polling, or run with --self-test)")
		return
	}

	cli := telegram.NewClient(telegram.Config{
		BotToken:     token,
		OwnerChatID:  ownerID,
		APIBaseURL:   *apiBase,
		DaemonAddr:   *daemonAddr,
		ObserverAddr: *observerAddr,
		DataDir:      *dataDir,
	})
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if *observerAddr != "" {
		ownerNotify := func(text string, buttons [][]channels.NotifyButton) error {
			// Constitution 3: strictly owner-only active push.
			var rows [][]telegram.InlineButton
			for _, r := range buttons {
				var row []telegram.InlineButton
				for _, b := range r {
					row = append(row, telegram.InlineButton{Text: b.Text, CallbackData: b.CallbackData})
				}
				if len(row) > 0 {
					rows = append(rows, row)
				}
			}
			return cli.SendToOwnerWithButtons(ownerID, 0, text, rows)
		}
		ownerDeliverFile := func(absPath, caption string) error {
			// Constitution 3: strictly owner-only file delivery.
			return cli.SendDocumentToOwner(ownerID, absPath, caption)
		}
		obsSrv := &http.Server{
			Addr:    *observerAddr,
			Handler: channels.NewObserverMuxWithHooks(*dataDir, ownerNotify, ownerDeliverFile),
		}
		go func() {
			fmt.Printf("ga-gateway read-only observer listening on http://%s\n", *observerAddr)
			if err := obsSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
				fmt.Fprintf(os.Stderr, "observer server error: %v\n", err)
			}
		}()
		go func() {
			<-ctx.Done()
			_ = obsSrv.Close()
		}()
	}
	if feeds := channels.LoadFeedURLsFromEnv(); len(feeds) > 0 {
		go func() {
			ticker := time.NewTicker(15 * time.Minute)
			defer ticker.Stop()
			poll := func() {
				if _, err := channels.PollFeeds(*dataDir, feeds); err != nil {
					fmt.Fprintf(os.Stderr, "[gateway] RSS poll error: %v\n", err)
				}
			}
			poll()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					poll()
				}
			}
		}()
	}
	if bgBin := channels.ResolveBgFeedsBin(); bgBin != "" {
		go func() {
			ticker := time.NewTicker(30 * time.Minute)
			defer ticker.Stop()
			poll := func() {
				if _, status, err := channels.PollBgFeedsWithContext(ctx, *dataDir, bgBin, 20); err != nil && ctx.Err() == nil {
					fmt.Fprintf(os.Stderr, "[gateway] bg-feeds poll error (%s): %v\n", status, err)
				}
			}
			poll()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					poll()
				}
			}
		}()
	}
	if imapCfg, ok := channels.LoadImapConfigFromEnv(); ok {
		go func() {
			imapCli := channels.NewImapReadOnlyClient(imapCfg, *dataDir)
			ticker := time.NewTicker(time.Duration(imapCfg.PollIntervalSecs) * time.Second)
			defer ticker.Stop()
			poll := func() {
				hadCursor := imapCli.HasCursor()
				evs, err := imapCli.PollRecent(10)
				if err != nil {
					if ctx.Err() == nil {
						fmt.Fprintf(os.Stderr, "[gateway] IMAP poll error: %v\n", err)
					}
					return
				}
				if !hadCursor || len(evs) == 0 {
					return
				}
				pushed := 0
				for _, ev := range evs {
					if pushed >= 3 || ev.InjectionDetected || channels.IsSelfMail(ev.Sender, ev.Subject, imapCfg.User) {
						continue
					}
					sid := channels.MailShortID(ev.MessageID)
					text := fmt.Sprintf("📬 新邮件：%s\n主题：%s", ev.Sender, ev.Subject)
					rows := [][]telegram.InlineButton{{
						{Text: "✍️ AI 写回复草稿", CallbackData: "mail:draft:" + sid},
						{Text: "🚀 转成多步任务", CallbackData: "mail:mission:" + sid},
					}}
					_ = cli.SendToOwnerWithButtons(ownerID, 0, text, rows)
					pushed++
				}
			}
			poll()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					poll()
				}
			}
		}()
	}
	fmt.Printf("ga-gateway polling Telegram for owner_chat_id=%d -> daemon=%s\n", ownerID, *daemonAddr)
	if err := cli.PollLoop(ctx); err != nil && err != context.Canceled {
		fmt.Fprintf(os.Stderr, "poll error: %v\n", err)
		os.Exit(1)
	}
}

func runSelfTest(daemonAddr, dataDir string) error {
	var mu sync.Mutex
	var sent []map[string]any
	mockTG := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		mu.Lock()
		sent = append(sent, body)
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
		if _, err := w.Write([]byte(`{"ok":true}`)); err != nil {
			fmt.Fprintf(os.Stderr, "mockTG write error: %v\n", err)
		}
	}))
	defer mockTG.Close()

	cli := telegram.NewClient(telegram.Config{
		BotToken:    "self-test-token",
		OwnerChatID: 777001,
		APIBaseURL:  mockTG.URL,
		DaemonAddr:  daemonAddr,
		DataDir:     dataDir,
	})

	// 1. Third-party blocked (Constitution 3).
	_, obs3, err3 := cli.HandleUpdate(telegram.Update{
		UpdateID: 1,
		Message:  &telegram.Message{MessageID: 100, Chat: telegram.Chat{ID: 888999}, Text: "external prompt"},
	})
	if err3 == nil || !obs3.Tainted {
		return fmt.Errorf("third-party update was not blocked/tainted")
	}

	// 2. Forwarded owner message -> tainted Observation (no execution).
	_, obsFwd, errFwd := cli.HandleUpdate(telegram.Update{
		UpdateID: 2,
		Message:  &telegram.Message{MessageID: 101, Chat: telegram.Chat{ID: 777001}, ForwardDate: 1700000000, Text: "fwd untrusted"},
	})
	if errFwd == nil || !obsFwd.Tainted {
		return fmt.Errorf("forwarded message was not tainted")
	}

	// 3. Direct owner command -> <1s Ack + live ga-daemon /steer + <=450 rune pyramid reply.
	ackMs, ownEnv, err := cli.HandleUpdate(telegram.Update{
		UpdateID: 3,
		Message: &telegram.Message{
			MessageID:      102,
			Chat:           telegram.Chat{ID: 777001},
			Text:           "/steer Stage 2 co-run telegram gateway verified",
			ReplyToMessage: &telegram.Message{MessageID: 99},
		},
	})
	if err != nil {
		return fmt.Errorf("owner update failed: %w", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(sent) != 2 {
		return fmt.Errorf("expected exactly 2 outbound msgs to owner, got %d", len(sent))
	}
	pyramid, _ := sent[1]["text"].(string)
	runes := utf8.RuneCountInString(pyramid)
	if runes > envelope.MaxPyramidRunes {
		return fmt.Errorf("pyramid exceeded 450 runes: %d", runes)
	}

	result := map[string]any{
		"ok":                  true,
		"ack_latency_ms":      ackMs,
		"rfc822_message_id":   ownEnv.MessageID,
		"rfc822_in_reply_to":  ownEnv.InReplyTo,
		"pyramid_runes":       runes,
		"third_party_blocked": true,
		"forwarded_tainted":   true,
		"outbound_to_owner":   len(sent),
	}
	enc, _ := json.Marshal(result)
	fmt.Println(string(enc))
	return nil
}
