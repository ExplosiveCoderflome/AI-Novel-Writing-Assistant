package telegram

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/generalagent/ga-gateway/internal/envelope"
)

var gateIDRe = regexp.MustCompile(`gate-[a-zA-Z0-9]+`)

func (c *Client) handleCallbackQuery(cb *CallbackQuery) (float64, envelope.Envelope, error) {
	env := envelope.Envelope{
		MessageID:     fmt.Sprintf("<tg-cb-%s@generalagent.local>", cb.ID),
		Channel:       "telegram",
		StreamKind:    "Observation",
		Tainted:       true,
		SenderID:      cb.From.ID,
		Body:          cb.Data,
		ReceivedAtUTC: time.Now().UTC().Format(time.RFC3339),
	}
	if cb.From.ID != c.cfg.OwnerChatID {
		return 0, env, ErrUnauthorizedSender
	}
	env.StreamKind = "Command"
	env.Tainted = false

	c.appendAudit(map[string]any{
		"ts":           time.Now().UTC().Format(time.RFC3339),
		"message_id":   env.MessageID,
		"in_reply_to":  "",
		"stream_kind":  env.StreamKind,
		"tainted":      env.Tainted,
		"sender_id":    env.SenderID,
		"body_preview": truncateRunes(env.Body, 80),
	})

	data := strings.TrimSpace(cb.Data)
	var decision, gateID, note, badge string
	switch {
	case data == "demo:ack":
		_ = c.AnswerCallbackQuery(cb.ID, "✅ 已收到确认")
		if cb.Message != nil && cb.Message.Chat.ID == c.cfg.OwnerChatID {
			updated := strings.TrimSpace(cb.Message.Text)
			if updated == "" {
				updated = "新版确认卡片演示"
			}
			updated += "\n\n✅ 已确认（一键按钮通道工作正常）"
			_ = c.EditOwnerMessageText(cb.Message.Chat.ID, cb.Message.MessageID, truncateRunes(updated, 1500))
		}
		return 0, env, nil
	case strings.HasPrefix(data, "kb:up:") || strings.HasPrefix(data, "kb:down:"):
		vote := "up"
		itemID := strings.TrimPrefix(data, "kb:up:")
		toast := "👍 已加权记录（反哺 Knowledge-RSI）"
		if strings.HasPrefix(data, "kb:down:") {
			vote = "down"
			itemID = strings.TrimPrefix(data, "kb:down:")
			toast = "👎 已记入降噪负样本（反哺 Knowledge-RSI）"
		}
		if _, err := c.daemonPost("/kb/feedback", map[string]any{
			"item_id": itemID,
			"vote":    vote,
		}, 10*time.Second); err != nil {
			_ = c.AnswerCallbackQuery(cb.ID, "记录失败: "+truncateRunes(err.Error(), 80))
			return 0, env, err
		}
		_ = c.AnswerCallbackQuery(cb.ID, toast)
		if cb.Message != nil && cb.Message.Chat.ID == c.cfg.OwnerChatID {
			updated := strings.TrimSpace(cb.Message.Text)
			if updated == "" {
				updated = "知识库精选 " + itemID
			}
			updated += "\n\n" + toast
			_ = c.EditOwnerMessageText(cb.Message.Chat.ID, cb.Message.MessageID, truncateRunes(updated, 1500))
		}
		return 0, env, nil
	case strings.HasPrefix(data, "csa:"):
		return c.handleCsaCallback(cb, env)
	case strings.HasPrefix(data, "sec:"):
		parts := strings.Split(data, ":")
		var secPayload map[string]any
		var toast string
		switch {
		case len(parts) >= 4 && parts[1] == "suspend":
			var pid int
			_, _ = fmt.Sscanf(parts[2], "%d", &pid)
			secPayload = map[string]any{"action": "suspend", "pid": pid, "alert_id": parts[3]}
			toast = fmt.Sprintf("🧊 已冻结进程 pid=%d", pid)
		case len(parts) >= 4 && parts[1] == "resume":
			var pid int
			_, _ = fmt.Sscanf(parts[2], "%d", &pid)
			secPayload = map[string]any{"action": "resume", "pid": pid, "alert_id": parts[3]}
			toast = fmt.Sprintf("▶️ 已解冻进程 pid=%d", pid)
		case len(parts) >= 3 && parts[1] == "allow":
			secPayload = map[string]any{"action": "allowlist", "alert_id": parts[2]}
			toast = "✅ 已加入白名单"
		case len(parts) >= 3 && parts[1] == "dismiss":
			secPayload = map[string]any{"action": "dismiss", "alert_id": parts[2]}
			toast = "已忽略此告警"
		default:
			_ = c.AnswerCallbackQuery(cb.ID, "未知安全操作")
			return 0, env, nil
		}
		if _, err := c.daemonPost("/security/action", secPayload, 10*time.Second); err != nil {
			_ = c.AnswerCallbackQuery(cb.ID, "执行失败: "+truncateRunes(err.Error(), 80))
			return 0, env, err
		}
		_ = c.AnswerCallbackQuery(cb.ID, toast)
		if cb.Message != nil && cb.Message.Chat.ID == c.cfg.OwnerChatID {
			updated := strings.TrimSpace(cb.Message.Text)
			if updated == "" {
				updated = "Aegis 安全告警"
			}
			updated += "\n\n" + toast
			_ = c.EditOwnerMessageText(cb.Message.Chat.ID, cb.Message.MessageID, truncateRunes(updated, 1500))
		}
		return 0, env, nil
	case strings.HasPrefix(data, "br:"):
		return c.handleBrainCallback(cb, env)
	case strings.HasPrefix(data, "msn:"):
		return c.handleMissionCallback(cb, env)
	case strings.HasPrefix(data, "mail:"):
		return c.handleMailCallback(cb, env)
	case strings.HasPrefix(data, "gate:opt_remember:"):
		rest := strings.TrimPrefix(data, "gate:opt_remember:")
		parts := strings.SplitN(rest, ":", 2)
		if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
			_ = c.AnswerCallbackQuery(cb.ID, "选项参数无效")
			return 0, env, nil
		}
		gateID = parts[0]
		decision = "opt_remember:" + parts[1]
		note = "selected option " + parts[1] + " and remembered default via Telegram"
		badge = "📌 已选方案 " + parts[1] + " 并记住默认"
	case strings.HasPrefix(data, "gate:opt:"):
		rest := strings.TrimPrefix(data, "gate:opt:")
		parts := strings.SplitN(rest, ":", 2)
		if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
			_ = c.AnswerCallbackQuery(cb.ID, "选项参数无效")
			return 0, env, nil
		}
		gateID = parts[0]
		decision = "opt:" + parts[1]
		note = "selected option " + parts[1] + " via Telegram 1-tap button"
		badge = "✅ 已选择方案 " + parts[1]
	case strings.HasPrefix(data, "gate:approve:"):
		decision = "approved"
		gateID = strings.TrimPrefix(data, "gate:approve:")
		note = "approved via Telegram 1-tap button"
		badge = "✅ 已批准并恢复"
	case strings.HasPrefix(data, "gate:reject:"):
		decision = "rejected"
		gateID = strings.TrimPrefix(data, "gate:reject:")
		note = "rejected via Telegram 1-tap button"
		badge = "❌ 已拒绝 / 保持暂停"
	default:
		_ = c.AnswerCallbackQuery(cb.ID, "未知操作")
		return 0, env, nil
	}

	if _, err := c.daemonPost("/autonomy/decide", map[string]any{
		"gate_id":  gateID,
		"decision": decision,
		"note":     note,
	}, 10*time.Second); err != nil {
		_ = c.AnswerCallbackQuery(cb.ID, "处理失败: "+truncateRunes(err.Error(), 80))
		return 0, env, err
	}

	_ = c.AnswerCallbackQuery(cb.ID, badge)
	if cb.Message != nil && cb.Message.Chat.ID == c.cfg.OwnerChatID {
		updated := strings.TrimSpace(cb.Message.Text)
		if updated == "" {
			updated = "决策请求 " + gateID
		}
		updated += "\n\n" + badge
		_ = c.EditOwnerMessageText(cb.Message.Chat.ID, cb.Message.MessageID, truncateRunes(updated, 1500))
	}
	return 0, env, nil
}

func (c *Client) tryPlainGateDecision(text, inReplyTo string) (string, bool, error) {
	trimmed := strings.TrimSpace(text)
	lc := strings.ToLower(trimmed)
	var decision, note string
	switch {
	case lc == "同意" || lc == "批准" || lc == "恢复" || lc == "好" || lc == "ok" || lc == "yes" || lc == "approve":
		decision = "approved"
		note = "approved via plain Telegram reply"
	case lc == "拒绝" || lc == "算了" || lc == "保持暂停" || lc == "reject" || lc == "no":
		decision = "rejected"
		note = "rejected via plain Telegram reply"
	case strings.HasPrefix(trimmed, "拒绝 ") || strings.HasPrefix(trimmed, "拒绝：") || strings.HasPrefix(trimmed, "拒绝:"):
		decision = "rejected"
		note = strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(strings.TrimPrefix(trimmed, "拒绝 "), "拒绝："), "拒绝:"))
	default:
		return "", false, nil
	}

	gateID := ""
	if m := gateIDRe.FindString(inReplyTo); m != "" {
		gateID = m
	} else {
		raw, err := c.daemonGet("/autonomy", 5*time.Second)
		if err != nil {
			return "", false, nil
		}
		var st struct {
			Pending []struct {
				ID    string `json:"id"`
				Title string `json:"title"`
			} `json:"pending_gates"`
		}
		if json.Unmarshal(raw, &st) != nil || len(st.Pending) == 0 {
			return "", false, nil
		}
		if len(st.Pending) > 1 {
			lines := []string{fmt.Sprintf("当前有 %d 个待确认事项，请直接点对应卡片上的按钮：", len(st.Pending))}
			for _, g := range st.Pending {
				lines = append(lines, "- "+g.Title)
			}
			return strings.Join(lines, "\n"), true, nil
		}
		gateID = st.Pending[0].ID
	}

	if _, err := c.daemonPost("/autonomy/decide", map[string]any{
		"gate_id":  gateID,
		"decision": decision,
		"note":     note,
	}, 10*time.Second); err != nil {
		return envelope.FormatPyramid("Decision failed", err.Error(), "Check ga-daemon"), true, err
	}
	if decision == "approved" {
		return "✅ 已批准并解锁目标。", true, nil
	}
	return "❌ 已拒绝并保持暂停（理由已记入经验库）。", true, nil
}

func (c *Client) observerBaseURL() string {
	addr := strings.TrimSpace(c.cfg.ObserverAddr)
	if addr == "" {
		return "http://127.0.0.1:18792"
	}
	if strings.HasPrefix(addr, "http://") || strings.HasPrefix(addr, "https://") {
		return strings.TrimRight(addr, "/")
	}
	return "http://" + strings.TrimRight(addr, "/")
}

func (c *Client) observerGet(path string, timeout time.Duration) ([]byte, error) {
	cli := &http.Client{Timeout: timeout}
	req, err := http.NewRequest(http.MethodGet, c.observerBaseURL()+path, nil)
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
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("observer HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return body, nil
}

func (c *Client) handleV11Command(cmd, text string, fields []string) (string, bool, error) {
	switch cmd {
	case "/remember":
		body := strings.TrimSpace(strings.TrimPrefix(text, fields[0]))
		if body == "" {
			return "用法：/remember key=value 或 /remember <经验规则>", true, nil
		}
		var payload map[string]any
		if k, v, ok := strings.Cut(body, "="); ok && strings.TrimSpace(k) != "" && !strings.Contains(strings.TrimSpace(k), " ") {
			payload = map[string]any{"kind": "pref", "key": strings.TrimSpace(k), "value": strings.TrimSpace(v), "evidence": "telegram"}
		} else {
			payload = map[string]any{"kind": "lesson", "domain": "owner", "rule_text": body, "evidence": "telegram"}
		}
		if _, err := c.daemonPost("/memory/remember", payload, 5*time.Second); err != nil {
			return envelope.FormatPyramid("Remember failed", err.Error(), "Check ga-daemon"), true, err
		}
		return "已写入 L2 长期记忆（append-only）：" + truncateRunes(body, 220), true, nil

	case "/recall":
		q := strings.TrimSpace(strings.TrimPrefix(text, fields[0]))
		if q == "" {
			return "用法：/recall <关键词>", true, nil
		}
		raw, err := c.daemonGet("/memory/recall?limit=4&q="+url.QueryEscape(q), 5*time.Second)
		if err != nil {
			return envelope.FormatPyramid("Recall failed", err.Error(), "Check ga-daemon"), true, err
		}
		var res struct {
			Lessons []struct {
				Domain string `json:"domain"`
				Title  string `json:"title"`
			} `json:"lessons"`
			KbHits []struct {
				Category string `json:"category"`
				Title    string `json:"title"`
			} `json:"kb_hits"`
		}
		if err := json.Unmarshal(raw, &res); err != nil {
			return envelope.FormatPyramid("Invalid recall payload", err.Error(), "Check ga-daemon"), true, err
		}
		var lines []string
		lines = append(lines, fmt.Sprintf("Recall '%s':", q))
		for _, l := range res.Lessons {
			lines = append(lines, fmt.Sprintf("- [Lesson/%s] %s", l.Domain, l.Title))
		}
		for _, h := range res.KbHits {
			lines = append(lines, fmt.Sprintf("- [KB/%s] %s", h.Category, h.Title))
		}
		if len(lines) == 1 {
			return fmt.Sprintf("未找到 '%s' 相关记忆或 xagent 笔记。", q), true, nil
		}
		return strings.Join(lines, "\n"), true, nil

	case "/profile":
		raw, err := c.daemonGet("/memory/profile", 5*time.Second)
		if err != nil {
			return envelope.FormatPyramid("Profile failed", err.Error(), "Check ga-daemon"), true, err
		}
		var prof struct {
			Prefs   []struct{ Key, Value string } `json:"prefs"`
			Lessons []any                         `json:"lessons"`
			KbDocs  int                           `json:"kb_docs"`
		}
		if err := json.Unmarshal(raw, &prof); err != nil {
			return envelope.FormatPyramid("Invalid profile payload", err.Error(), "Check ga-daemon"), true, err
		}
		return fmt.Sprintf("L2 认知档案 · Prefs=%d | Lessons=%d | xagentKB=%d篇", len(prof.Prefs), len(prof.Lessons), prof.KbDocs), true, nil

	case "/autonomy":
		sub := "status"
		if len(fields) >= 2 {
			sub = strings.ToLower(fields[1])
		}
		switch sub {
		case "pause":
			_, err := c.daemonPost("/autonomy/pause", map[string]any{}, 5*time.Second)
			if err != nil {
				return envelope.FormatPyramid("Pause failed", err.Error(), "Check ga-daemon"), true, err
			}
			return "自主调度已暂停（/autonomy resume 恢复）。", true, nil
		case "resume":
			_, err := c.daemonPost("/autonomy/resume", map[string]any{}, 5*time.Second)
			if err != nil {
				return envelope.FormatPyramid("Resume failed", err.Error(), "Check ga-daemon"), true, err
			}
			return "自主调度已恢复运行。", true, nil
		case "run":
			if len(fields) < 3 || strings.TrimSpace(fields[2]) == "" {
				return "用法：/autonomy run <target_id>（发「定时任务」查看可用 ID）", true, nil
			}
			target := strings.TrimSpace(fields[2])
			if _, err := c.daemonPost("/autonomy/trigger", map[string]any{"target_id": target}, 25*time.Second); err != nil {
				return envelope.FormatPyramid("Trigger failed", err.Error(), "Check target id"), true, err
			}
			return fmt.Sprintf("已触发目标 %s 完成一轮检查。", target), true, nil
		default:
			raw, err := c.daemonGet("/autonomy", 5*time.Second)
			if err != nil {
				return envelope.FormatPyramid("Autonomy status failed", err.Error(), "Check ga-daemon"), true, err
			}
			var st struct {
				Paused  bool  `json:"paused"`
				Cycles  int64 `json:"cycles_completed"`
				Targets []any `json:"targets"`
				Pending []struct {
					ID    string `json:"id"`
					Title string `json:"title"`
				} `json:"pending_gates"`
			}
			if err := json.Unmarshal(raw, &st); err != nil {
				return envelope.FormatPyramid("Invalid autonomy payload", err.Error(), "Check ga-daemon"), true, err
			}
			msg := fmt.Sprintf("Autonomy paused=%v | Cycles=%d | Targets=%d | PendingGates=%d", st.Paused, st.Cycles, len(st.Targets), len(st.Pending))
			for _, g := range st.Pending {
				msg += fmt.Sprintf("\n- %s: %s", g.ID, g.Title)
			}
			return msg, true, nil
		}

	case "/approve", "/reject":
		if len(fields) < 2 {
			return fmt.Sprintf("用法：%s <gate_id> [备注]", cmd), true, nil
		}
		gateID := fields[1]
		note := ""
		if len(fields) >= 3 {
			note = strings.TrimSpace(strings.Join(fields[2:], " "))
		}
		decision := "approved"
		if cmd == "/reject" {
			decision = "rejected"
		}
		if _, err := c.daemonPost("/autonomy/decide", map[string]any{"gate_id": gateID, "decision": decision, "note": note}, 5*time.Second); err != nil {
			return envelope.FormatPyramid("Gate decide failed", err.Error(), "Verify gate_id"), true, err
		}
		return fmt.Sprintf("Gate %s -> %s（目标已解锁）", gateID, decision), true, nil

	case "/security":
		return c.formatSecurityStatus()

	case "/audit":
		arg := strings.TrimSpace(strings.TrimPrefix(text, fields[0]))
		return c.handleCsaAuditCommand(arg)

	case "/features":
		q := strings.TrimSpace(strings.TrimPrefix(text, fields[0]))
		return c.formatFeatures(q)

	case "/jobs":
		q := strings.TrimSpace(strings.TrimPrefix(text, fields[0]))
		return c.formatJobsOverview(q)

	case "/brain":
		return c.formatBrainStatusAndPushCard()

	case "/backup":
		raw, err := c.daemonPost("/backup/run", map[string]any{}, 60*time.Second)
		if err != nil {
			return envelope.FormatPyramid("Backup failed", err.Error(), "Check GDrive mount"), true, err
		}
		var m struct {
			FileCount      int    `json:"file_count"`
			EncryptedBytes int    `json:"encrypted_bytes"`
			ArchivePath    string `json:"archive_path"`
		}
		if err := json.Unmarshal(raw, &m); err != nil {
			return "加密冷备份已完成。", true, nil
		}
		return fmt.Sprintf("加密冷备份完成\nFiles=%d | Bytes=%d | VaultExcluded=true\n%s", m.FileCount, m.EncryptedBytes, m.ArchivePath), true, nil

	case "/social":
		cli := &http.Client{Timeout: 30 * time.Second}
		req, _ := http.NewRequest(http.MethodPost, c.observerBaseURL()+"/feeds/poll", strings.NewReader("{}"))
		req.Header.Set("Content-Type", "application/json")
		if tok := c.controlToken(); tok != "" {
			req.Header.Set("X-GA-Token", tok)
		}
		resp, err := cli.Do(req)
		if err != nil {
			return envelope.FormatPyramid("Social poll failed", err.Error(), "Check observer :18792"), true, err
		}
		defer resp.Body.Close()
		var pr struct {
			BgFeedsAdded  int    `json:"bgfeeds_added"`
			BgFeedsStatus string `json:"bgfeeds_status"`
			FeedsAdded    int    `json:"feeds_added"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&pr)
		digest := ""
		if bBody, bErr := c.observerGet("/brief?limit=5", 5*time.Second); bErr == nil {
			var b struct {
				Digest string `json:"digest"`
			}
			if json.Unmarshal(bBody, &b) == nil {
				digest = b.Digest
			}
		}
		header := fmt.Sprintf("只读社媒同步完成（bg=%d/%s, rss=%d）", pr.BgFeedsAdded, pr.BgFeedsStatus, pr.FeedsAdded)
		if digest != "" {
			return header + "\n" + digest, true, nil
		}
		return header, true, nil

	case "/brief":
		body, err := c.observerGet("/brief?limit=5", 5*time.Second)
		if err != nil {
			return envelope.FormatPyramid("Brief unavailable", err.Error(), "Check observer :18792"), true, err
		}
		var b struct {
			Digest string `json:"digest"`
		}
		if json.Unmarshal(body, &b) == nil && b.Digest != "" {
			return b.Digest, true, nil
		}
		return "暂无最新只读观察简报。", true, nil
	}
	return "", false, nil
}

func (c *Client) formatSecurityStatus() (string, bool, error) {
	raw, err := c.daemonGet("/security/status", 10*time.Second)
	if err != nil {
		return envelope.FormatPyramid("Security status failed", err.Error(), "Check ga-daemon"), true, err
	}
	var st struct {
		ResponseMode          string `json:"response_mode"`
		ClipboardGuardEnabled bool   `json:"clipboard_guard_enabled"`
		ClipboardActiveNow    bool   `json:"clipboard_active_now"`
		ClipboardClearSecs    int    `json:"clipboard_clear_after_secs"`
		CanariesArmed         int    `json:"canaries_armed"`
		OpenAlertsCount       int    `json:"open_alerts_count"`
		SupplyChain *struct {
			PackagesAudited int `json:"packages_audited"`
			MaliciousCount  int `json:"malicious_count"`
			CveCount        int `json:"cve_count"`
			SkillsAudited   int `json:"skills_audited"`
		} `json:"supply_chain"`
		Posture struct {
			Score                    int      `json:"score"`
			DefenderEnabled          bool     `json:"defender_enabled"`
			FirewallAllEnabled       bool     `json:"firewall_all_enabled"`
			ConfirmedIncidents       []string `json:"confirmed_incidents"`
			HardeningRecommendations []string `json:"hardening_recommendations"`
		} `json:"posture"`
	}
	if err := json.Unmarshal(raw, &st); err != nil {
		return envelope.FormatPyramid("Invalid security payload", err.Error(), "Check ga-daemon"), true, err
	}
	defStr := "异常"
	if st.Posture.DefenderEnabled {
		defStr = "正常"
	}
	fwStr := "异常"
	if st.Posture.FirewallAllEnabled {
		fwStr = "正常"
	}
	cbStr := "已暂停"
	if st.ClipboardGuardEnabled && st.ClipboardActiveNow {
		cbStr = fmt.Sprintf("守护中(%ds)", st.ClipboardClearSecs)
	}
	lines := []string{
		fmt.Sprintf("🛡️ Aegis 安全体检 · 评分 %d/100（%s）", st.Posture.Score, st.ResponseMode),
		fmt.Sprintf("Defender: %s | 防火墙: %s | 剪贴板: %s", defStr, fwStr, cbStr),
		fmt.Sprintf("蜜罐诱饵: %d | 确认威胁: %d | 加固建议: %d | 待处理告警: %d", st.CanariesArmed, len(st.Posture.ConfirmedIncidents), len(st.Posture.HardeningRecommendations), st.OpenAlertsCount),
	}
	if st.SupplyChain != nil {
		lines = append(lines, fmt.Sprintf("供应链: 包=%d | 恶意包=%d | CVE加固=%d | Skills/MCP=%d",
			st.SupplyChain.PackagesAudited, st.SupplyChain.MaliciousCount, st.SupplyChain.CveCount, st.SupplyChain.SkillsAudited))
	}
	if len(st.Posture.HardeningRecommendations) > 0 {
		lines = append(lines, "加固提示（审阅 scripts/aegis_harden_firewall.ps1）：")
		for i, r := range st.Posture.HardeningRecommendations {
			if i >= 3 {
				break
			}
			lines = append(lines, "- "+truncateRunes(r, 90))
		}
	}
	return strings.Join(lines, "\n"), true, nil
}

func (c *Client) formatFeatures(q string) (string, bool, error) {
	path := "/features"
	trimmed := strings.TrimSpace(q)
	if trimmed != "" {
		path = "/features?q=" + url.QueryEscape(trimmed)
	}
	raw, err := c.daemonGet(path, 5*time.Second)
	if err != nil {
		return envelope.FormatPyramid("Features unavailable", err.Error(), "Check ga-daemon"), true, err
	}
	var payload struct {
		Version       string `json:"version"`
		TotalFeatures int    `json:"total_features"`
		Categories    []struct {
			ID     string `json:"id"`
			Name   string `json:"name"`
			NameZH string `json:"name_zh"`
			Order  int    `json:"order"`
		} `json:"categories"`
		Features []struct {
			ID         string   `json:"id"`
			Category   string   `json:"category"`
			Status     string   `json:"status"`
			Name       string   `json:"name"`
			NameZH     string   `json:"name_zh"`
			SummaryZH  string   `json:"summary_zh"`
			HowToUseZH string   `json:"how_to_use_zh"`
			Triggers   []string `json:"triggers"`
		} `json:"features"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return envelope.FormatPyramid("Invalid features payload", err.Error(), "Check ga-daemon"), true, err
	}

	if trimmed != "" {
		if len(payload.Features) == 0 {
			return fmt.Sprintf("没找到和「%s」相关的功能。\n发「功能列表」可以查看全部 %d 项功能。", trimmed, payload.TotalFeatures), true, nil
		}
		lines := []string{fmt.Sprintf("🔍 找到 %d 项与「%s」相关的功能：", len(payload.Features), trimmed)}
		for i, f := range payload.Features {
			if i >= 8 {
				lines = append(lines, fmt.Sprintf("…还有 %d 项，可换个更具体的词或打开 http://127.0.0.1:18790 搜索。", len(payload.Features)-8))
				break
			}
			icon := "✅"
			if f.Status != "active" {
				icon = "⏸"
			}
			name := f.NameZH
			if name == "" {
				name = f.Name
			}
			lines = append(lines, fmt.Sprintf("\n%s %s\n说明：%s\n怎么用：%s", icon, name, f.SummaryZH, f.HowToUseZH))
		}
		return truncateRunes(strings.Join(lines, "\n"), 3600), true, nil
	}

	lines := []string{fmt.Sprintf("📖 GeneralAgent %s 功能速查（共 %d 项）", payload.Version, payload.TotalFeatures)}
	for _, cat := range payload.Categories {
		catTitle := cat.NameZH
		if catTitle == "" {
			catTitle = cat.Name
		}
		var group []string
		for _, f := range payload.Features {
			if f.Category != cat.ID {
				continue
			}
			icon := "✅"
			if f.Status != "active" {
				icon = "⏸"
			}
			name := f.NameZH
			if name == "" {
				name = f.Name
			}
			hint := ""
			if len(f.Triggers) > 0 {
				hint = " [" + truncateRunes(f.Triggers[0], 22) + "]"
			}
			group = append(group, fmt.Sprintf("  %s %s%s", icon, name, hint))
		}
		if len(group) > 0 {
			lines = append(lines, "\n"+catTitle)
			lines = append(lines, group...)
		}
	}
	lines = append(lines, "\n💡 发「查功能 关键词」（如：查功能 备份 / 查功能 安全）看详细用法，或打开 http://127.0.0.1:18790")
	return truncateRunes(strings.Join(lines, "\n"), 3800), true, nil
}

func (c *Client) tryPlainFeatureLookup(text string) (string, bool, error) {
	trimmed := strings.TrimSpace(text)
	switch trimmed {
	case "功能列表", "有哪些功能", "功能目录", "查功能", "你会什么", "你能做什么":
		return c.formatFeatures("")
	}
	for _, prefix := range []string{"查功能 ", "查功能：", "查功能:", "功能列表 ", "功能列表：", "功能列表:"} {
		if strings.HasPrefix(trimmed, prefix) {
			q := strings.TrimSpace(strings.TrimPrefix(trimmed, prefix))
			return c.formatFeatures(q)
		}
	}
	return "", false, nil
}
