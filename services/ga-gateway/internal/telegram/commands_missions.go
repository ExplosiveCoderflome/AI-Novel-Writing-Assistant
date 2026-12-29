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
	worker = "auto"
	trimmed := strings.TrimSpace(raw)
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
			return worker, prompt
		}
	}
	return worker, trimmed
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
	}
	return "", false, nil
}

func (c *Client) tryPlainMissionLookup(text string) (string, bool, error) {
	trimmed := strings.TrimSpace(text)
	switch trimmed {
	case "任务进度", "任务列表", "多步任务", "查进度":
		return c.formatMissions("")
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
	worker, prompt := parseDoArgs(raw)
	if prompt == "" {
		return "用法：/do [hermes|agy|local] <任务内容>\n例如：/do hermes 写一个 hello.txt\n或者：/do agy 检查并总结当前脚本", true, nil
	}
	rawResp, err := c.daemonPost("/missions/run", map[string]any{
		"prompt": prompt,
		"worker": worker,
		"source": "telegram",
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
