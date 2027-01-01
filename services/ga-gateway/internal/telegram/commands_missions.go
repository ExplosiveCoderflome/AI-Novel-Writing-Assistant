package telegram

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/generalagent/ga-gateway/internal/envelope"
)

type missionArtifact struct {
	Path      string `json:"path"`
	Change    string `json:"change"`
	SizeBytes int64  `json:"size_bytes"`
	SHA256    string `json:"sha256"`
}

type missionRecord struct {
	ID              string            `json:"id"`
	Prompt          string            `json:"prompt"`
	Worker          string            `json:"worker"`
	RequestedWorker string            `json:"requested_worker"`
	Status          string            `json:"status"`
	DurationMs      int64             `json:"duration_ms"`
	OutputSummary   string            `json:"output_summary"`
	ErrorMessage    string            `json:"error_message"`
	Artifacts       []missionArtifact `json:"artifacts"`
	CreatedAt       string            `json:"created_at"`
}

type missionsOverview struct {
	ActiveCount   int `json:"active_count"`
	MaxConcurrent int `json:"max_concurrent"`
	Workers       map[string]struct {
		Available bool   `json:"available"`
		Role      string `json:"role"`
	} `json:"workers"`
	Missions []missionRecord `json:"missions"`
}

func parseDoArgs(raw string) (worker string, prompt string) {
	_, worker, prompt = parseDoArgsWithAlias(raw)
	return worker, prompt
}

func parseDoArgsWithAlias(raw string) (alias string, worker string, prompt string) {
	worker = "auto"
	trimmed := strings.TrimSpace(raw)
	if strings.HasPrefix(trimmed, "@") {
		if sp := strings.IndexAny(trimmed, " \t\n"); sp > 1 {
			alias = strings.ToLower(strings.TrimPrefix(trimmed[:sp], "@"))
			trimmed = strings.TrimSpace(trimmed[sp:])
		}
	}
	lc := strings.ToLower(trimmed)
	for _, prefix := range []struct {
		flag   string
		worker string
	}{
		{"hermes ", "hermes"},
		{"hermes:", "hermes"},
		{"hermes：", "hermes"},
		{"agy ", "agy"},
		{"agy:", "agy"},
		{"agy：", "agy"},
		{"local ", "local-4090"},
		{"local-4090 ", "local-4090"},
		{"纯本地:", "local-4090"},
		{"纯本地：", "local-4090"},
	} {
		if strings.HasPrefix(lc, prefix.flag) {
			worker = prefix.worker
			prompt = strings.TrimSpace(trimmed[len(prefix.flag):])
			if prefix.worker == "local-4090" && strings.HasPrefix(prefix.flag, "纯本地") {
				prompt = trimmed
			}
			return alias, worker, prompt
		}
	}
	return alias, worker, trimmed
}

func (c *Client) handleMissionCommand(cmd, text string, fields []string) (string, bool, error) {
	switch cmd {
	case "/do":
		arg := strings.TrimSpace(strings.TrimPrefix(text, fields[0]))
		return c.startMissionFromText(arg)
	case "/missions":
		id := ""
		if len(fields) >= 2 {
			id = strings.TrimSpace(fields[1])
		}
		return c.formatMissions(id)
	case "/cancel":
		if len(fields) < 2 {
			return "用法：/cancel <任务ID>（例如 /cancel msn-1234abcd）", true, nil
		}
		return c.cancelMissionByID(strings.TrimSpace(fields[1]))
	case "/recipe", "/recipes":
		return c.formatRecipes()
	case "/run":
		if len(fields) < 2 {
			return "用法：/run <配方名>（先发 /recipe 查看列表）", true, nil
		}
		return c.runRecipeByName(strings.TrimSpace(fields[1]))
	case "/schedule":
		name := ""
		cadence := "daily"
		if len(fields) >= 2 {
			name = strings.TrimSpace(fields[1])
		}
		if len(fields) >= 3 {
			cadence = strings.TrimSpace(fields[2])
		}
		return c.scheduleRecipeCommand(name, cadence)
	case "/unschedule":
		name := ""
		if len(fields) >= 2 {
			name = strings.TrimSpace(fields[1])
		}
		return c.unscheduleRecipeCommand(name)
	}
	return "", false, nil
}

func (c *Client) tryPlainMissionLookup(text string) (string, bool, error) {
	trimmed := strings.TrimSpace(text)
	switch trimmed {
	case "任务进度", "任务列表", "多步任务", "查进度":
		return c.formatMissions("")
	case "常用配方", "配方列表":
		return c.formatRecipes()
	}
	for _, p := range []string{"跑配方 ", "跑配方：", "跑配方:"} {
		if strings.HasPrefix(trimmed, p) {
			return c.runRecipeByName(strings.TrimSpace(strings.TrimPrefix(trimmed, p)))
		}
	}
	for _, p := range []string{"定时配方 ", "定时配方：", "定时配方:"} {
		if strings.HasPrefix(trimmed, p) {
			parts := strings.Fields(strings.TrimSpace(strings.TrimPrefix(trimmed, p)))
			name := ""
			cadence := "daily"
			if len(parts) >= 1 {
				name = parts[0]
			}
			if len(parts) >= 2 {
				cadence = parts[1]
			}
			return c.scheduleRecipeCommand(name, cadence)
		}
	}
	for _, p := range []string{"取消定时配方 ", "取消定时配方：", "取消定时配方:"} {
		if strings.HasPrefix(trimmed, p) {
			return c.unscheduleRecipeCommand(strings.TrimSpace(strings.TrimPrefix(trimmed, p)))
		}
	}
	for _, p := range []string{"帮我做 ", "帮我做：", "帮我做:", "执行任务 ", "执行任务：", "执行任务:"} {
		if strings.HasPrefix(trimmed, p) {
			return c.startMissionFromText(strings.TrimSpace(strings.TrimPrefix(trimmed, p)))
		}
	}
	for _, p := range []string{"取消任务 ", "取消任务：", "取消任务:"} {
		if strings.HasPrefix(trimmed, p) {
			return c.cancelMissionByID(strings.TrimSpace(strings.TrimPrefix(trimmed, p)))
		}
	}
	for _, p := range []string{"查进度 ", "查进度：", "查进度:"} {
		if strings.HasPrefix(trimmed, p) {
			return c.formatMissions(strings.TrimSpace(strings.TrimPrefix(trimmed, p)))
		}
	}
	return "", false, nil
}

func (c *Client) startMissionFromText(raw string) (string, bool, error) {
	alias, worker, prompt := parseDoArgsWithAlias(raw)
	if prompt == "" {
		return "用法：/do [@工作区] [hermes|agy|local] <任务内容>\n例如：/do @xagent hermes 总结最新笔记写 brief.md\n或者：/do agy 检查并总结当前脚本", true, nil
	}
	rawResp, err := c.daemonPost("/missions/run", map[string]any{
		"prompt":          prompt,
		"worker":          worker,
		"workspace_alias": alias,
		"source":          "telegram",
	}, 10*time.Second)
	if err != nil {
		return envelope.FormatPyramid("Mission blocked/failed", err.Error(), "Check /missions or /resume"), true, err
	}
	var out struct {
		Accepted bool          `json:"accepted"`
		Mission  missionRecord `json:"mission"`
	}
	if err := json.Unmarshal(rawResp, &out); err != nil {
		return envelope.FormatPyramid("Invalid mission response", err.Error(), "Check ga-daemon"), true, err
	}
	return fmt.Sprintf(
		"🚀 已启动多步任务 %s\n执行器：%s（请求：%s）\n任务：%s\n完成后会自动推送结果；随时发 /missions %s 查进度，或 /cancel %s 取消。",
		out.Mission.ID, out.Mission.Worker, out.Mission.RequestedWorker,
		truncateRunes(out.Mission.Prompt, 120), out.Mission.ID, out.Mission.ID,
	), true, nil
}

func (c *Client) formatMissions(id string) (string, bool, error) {
	if id != "" {
		raw, err := c.daemonGet("/missions/detail?id="+url.QueryEscape(id), 8*time.Second)
		if err != nil {
			return fmt.Sprintf("没找到任务 %s（或后台未就绪）。", id), true, err
		}
		var m missionRecord
		if err := json.Unmarshal(raw, &m); err != nil {
			return envelope.FormatPyramid("Invalid mission payload", err.Error(), "Check ga-daemon"), true, err
		}
		artLine := "无文件变更"
		if len(m.Artifacts) > 0 {
			var names []string
			for _, a := range m.Artifacts {
				names = append(names, fmt.Sprintf("%s(%s,%dB)", a.Path, a.Change, a.SizeBytes))
			}
			artLine = strings.Join(names, ", ")
		}
		lines := []string{
			fmt.Sprintf("📋 任务 %s · %s（%s · %dms）", m.ID, m.Status, m.Worker, m.DurationMs),
			"内容：" + truncateRunes(m.Prompt, 120),
			"产物：" + truncateRunes(artLine, 200),
		}
		if m.ErrorMessage != "" {
			lines = append(lines, "错误："+truncateRunes(m.ErrorMessage, 160))
		}
		if m.OutputSummary != "" {
			lines = append(lines, "结果："+truncateRunes(m.OutputSummary, 280))
		}
		return strings.Join(lines, "\n"), true, nil
	}

	raw, err := c.daemonGet("/missions?limit=6", 8*time.Second)
	if err != nil {
		return envelope.FormatPyramid("Missions unavailable", err.Error(), "Check ga-daemon"), true, err
	}
	var ov missionsOverview
	if err := json.Unmarshal(raw, &ov); err != nil {
		return envelope.FormatPyramid("Invalid missions payload", err.Error(), "Check ga-daemon"), true, err
	}
	lines := []string{
		fmt.Sprintf("🚀 多步任务中心（运行中 %d/%d · 执行器：hermes=%v / agy=%v）",
			ov.ActiveCount, ov.MaxConcurrent, ov.Workers["hermes"].Available, ov.Workers["agy"].Available),
	}
	if len(ov.Missions) == 0 {
		lines = append(lines, "暂无历史任务。发「/do <任务>」或「帮我做 <任务>」即可开始。")
	} else {
		for _, m := range ov.Missions {
			icon := "⏳"
			switch m.Status {
			case "completed":
				icon = "✅"
			case "failed":
				icon = "❌"
			case "cancelled":
				icon = "🛑"
			case "timed_out":
				icon = "⏱️"
			}
			lines = append(lines, fmt.Sprintf("%s %s [%s · %s] %s",
				icon, m.ID, m.Worker, m.Status, truncateRunes(m.Prompt, 42)))
		}
	}
	return strings.Join(lines, "\n"), true, nil
}

func (c *Client) cancelMissionByID(id string) (string, bool, error) {
	if id == "" {
		return "用法：/cancel <任务ID>", true, nil
	}
	raw, err := c.daemonPost("/missions/cancel", map[string]any{"id": id}, 8*time.Second)
	if err != nil {
		return fmt.Sprintf("取消任务 %s 失败：%s", id, truncateRunes(err.Error(), 120)), true, err
	}
	var res struct {
		ID         string `json:"id"`
		Cancelling bool   `json:"cancelling"`
		Status     string `json:"status"`
	}
	_ = json.Unmarshal(raw, &res)
	if res.Cancelling {
		return fmt.Sprintf("🛑 已向任务 %s 发送取消指令（最多 250ms 内停止）。", id), true, nil
	}
	return fmt.Sprintf("任务 %s 当前不在运行中（状态：%s）。", id, res.Status), true, nil
}

func (c *Client) formatRecipes() (string, bool, error) {
	raw, err := c.daemonGet("/recipes", 8*time.Second)
	if err != nil {
		return envelope.FormatPyramid("Recipes unavailable", err.Error(), "Check ga-daemon"), true, err
	}
	var out struct {
		Recipes []struct {
			Name           string `json:"name"`
			Worker         string `json:"worker"`
			WorkspaceAlias string `json:"workspace_alias"`
			RunCount       int64  `json:"run_count"`
			PromptTemplate string `json:"prompt_template"`
		} `json:"recipes"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return envelope.FormatPyramid("Invalid recipes payload", err.Error(), "Check ga-daemon"), true, err
	}
	if len(out.Recipes) == 0 {
		return "暂无保存的常用配方。任务完成后点卡片上的「⭐ 存为配方」即可。", true, nil
	}
	lines := []string{fmt.Sprintf("⭐ 常用任务配方（共 %d 个）", len(out.Recipes))}
	for _, r := range out.Recipes {
		ws := ""
		if r.WorkspaceAlias != "" {
			ws = " @" + r.WorkspaceAlias
		}
		lines = append(lines, fmt.Sprintf("• %s [%s%s · %d次] %s", r.Name, r.Worker, ws, r.RunCount, truncateRunes(r.PromptTemplate, 36)))
	}
	lines = append(lines, "\n发「/run 配方名」或「跑配方 配方名」即可一键重跑。")
	return strings.Join(lines, "\n"), true, nil
}

func (c *Client) runRecipeByName(name string) (string, bool, error) {
	rawResp, err := c.daemonPost("/recipes/run", map[string]any{"name": name}, 10*time.Second)
	if err != nil {
		return fmt.Sprintf("启动配方 %s 失败：%s", name, truncateRunes(err.Error(), 120)), true, err
	}
	var out struct {
		Mission missionRecord `json:"mission"`
	}
	_ = json.Unmarshal(rawResp, &out)
	return fmt.Sprintf("▶️ 已按配方「%s」启动任务 %s（%s）。", name, out.Mission.ID, out.Mission.Worker), true, nil
}

func (c *Client) handleMissionCallback(cb *CallbackQuery, env envelope.Envelope) (float64, envelope.Envelope, error) {
	parts := strings.Split(strings.TrimSpace(cb.Data), ":")
	if len(parts) < 3 {
		_ = c.AnswerCallbackQuery(cb.ID, "未知任务操作")
		return 0, env, nil
	}
	op, mid := parts[1], parts[2]
	switch op {
	case "files":
		raw, err := c.daemonPost("/missions/deliver", map[string]any{"mission_id": mid}, 15*time.Second)
		if err != nil {
			_ = c.AnswerCallbackQuery(cb.ID, "产物被拦截或不存在")
			_ = c.SendToOwner(c.cfg.OwnerChatID, 0, fmt.Sprintf("⚠️ 无法发送 %s 的产物：%s", mid, truncateRunes(err.Error(), 180)))
			return 0, env, err
		}
		var res struct {
			Files []struct {
				RelPath string `json:"rel_path"`
				AbsPath string `json:"abs_path"`
			} `json:"files"`
		}
		_ = json.Unmarshal(raw, &res)
		sent := 0
		for _, f := range res.Files {
			if err := c.SendDocumentToOwner(c.cfg.OwnerChatID, f.AbsPath, fmt.Sprintf("%s · %s", mid, f.RelPath)); err == nil {
				sent++
			}
		}
		_ = c.AnswerCallbackQuery(cb.ID, fmt.Sprintf("📎 已发送 %d 个文件", sent))
	case "retry":
		raw, err := c.daemonPost("/missions/retry", map[string]any{"mission_id": mid}, 10*time.Second)
		if err != nil {
			_ = c.AnswerCallbackQuery(cb.ID, "换引擎接力失败")
			return 0, env, err
		}
		var out struct {
			Mission missionRecord `json:"mission"`
		}
		_ = json.Unmarshal(raw, &out)
		_ = c.AnswerCallbackQuery(cb.ID, fmt.Sprintf("🔄 已交给 %s 接力", out.Mission.Worker))
		_ = c.SendToOwner(c.cfg.OwnerChatID, 0, fmt.Sprintf("🔄 已带轨迹接力启动 %s（%s），完成后会自动通知。", out.Mission.ID, out.Mission.Worker))
	case "save":
		raw, err := c.daemonPost("/recipes/save", map[string]any{"mission_id": mid}, 10*time.Second)
		if err != nil {
			_ = c.AnswerCallbackQuery(cb.ID, "保存配方失败")
			return 0, env, err
		}
		var out struct {
			Recipe struct {
				Name string `json:"name"`
			} `json:"recipe"`
		}
		_ = json.Unmarshal(raw, &out)
		_ = c.AnswerCallbackQuery(cb.ID, "⭐ 已存为配方："+out.Recipe.Name)
		btns := [][]InlineButton{{{Text: "⏰ 设为每天自动跑", CallbackData: "msn:sched:" + out.Recipe.Name}}}
		_ = c.SendToOwnerWithButtons(c.cfg.OwnerChatID, 0, fmt.Sprintf("⭐ 已保存结构化配方「%s」，以后发 /run %s 即可一键复跑。", out.Recipe.Name, out.Recipe.Name), btns)
	case "mark_bad":
		if _, err := c.daemonPost("/missions/"+mid+"/mark_bad", map[string]any{
			"reason": "marked bad via Telegram button",
		}, 10*time.Second); err != nil {
			_ = c.AnswerCallbackQuery(cb.ID, "标记错例失败")
			return 0, env, err
		}
		toast := "⚠️ 已标为错例并生成待审回归草稿"
		_ = c.AnswerCallbackQuery(cb.ID, toast)
		if cb.Message != nil && cb.Message.Chat.ID == c.cfg.OwnerChatID {
			updated := strings.TrimSpace(cb.Message.Text)
			if updated == "" {
				updated = "任务 " + mid
			}
			updated += "\n\n" + toast
			_ = c.EditOwnerMessageText(cb.Message.Chat.ID, cb.Message.MessageID, truncateRunes(updated, 1500))
		}
	case "cancel", "diff", "export", "go", "chat", "sched":
		return c.handleMissionUxCallback(op, mid, cb, env)
	default:
		_ = c.AnswerCallbackQuery(cb.ID, "未知任务操作")
	}
	return 0, env, nil
}
