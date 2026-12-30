package telegram

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/generalagent/ga-gateway/internal/envelope"
)

func (c *Client) handleReflexCommand(cmd, text string, fields []string) (string, bool, error) {
	switch cmd {
	case "/reflex", "/reflexes":
		msg, err := c.formatReflexes()
		return msg, true, err
	case "/compile":
		if len(fields) < 2 {
			return "用法：/compile <配方名>（先发 /recipe 查看已有配方）", true, nil
		}
		msg, err := c.compileReflexCmd(strings.TrimSpace(fields[1]))
		return msg, true, err
	case "/heal":
		if len(fields) < 2 {
			return "用法：/heal <反射名>（先发 /reflex 查看列表）", true, nil
		}
		msg, err := c.healReflexCmd(strings.TrimSpace(fields[1]))
		return msg, true, err
	case "/expert", "/experts":
		arg := strings.TrimSpace(strings.TrimPrefix(text, fields[0]))
		if arg == "" {
			msg, err := c.formatExperts()
			return msg, true, err
		}
		parts := strings.SplitN(arg, " ", 2)
		if len(parts) < 2 || strings.TrimSpace(parts[1]) == "" {
			return "用法：/expert <专家ID> <要分析的内容>\n（不带参数发 /expert 可查看专家列表）", true, nil
		}
		msg, err := c.runExpertCmd(strings.TrimSpace(parts[0]), strings.TrimSpace(parts[1]))
		return msg, true, err
	}
	return "", false, nil
}

func (c *Client) tryPlainReflexLookup(text string) (string, bool, error) {
	switch strings.TrimSpace(text) {
	case "条件反射", "反射列表", "已编译技能":
		msg, err := c.formatReflexes()
		return msg, true, err
	case "专家列表", "认知专家":
		msg, err := c.formatExperts()
		return msg, true, err
	}
	return "", false, nil
}

func (c *Client) formatReflexes() (string, error) {
	raw, err := c.daemonGet("/reflexes", 8*time.Second)
	if err != nil {
		return envelope.FormatPyramid("Reflexes unavailable", err.Error(), "Check ga-daemon"), err
	}
	var out struct {
		Count          int `json:"count"`
		CognitiveCount int `json:"cognitive_count"`
		Reflexes       []struct {
			Slug           string  `json:"slug"`
			Version        int64   `json:"version"`
			Status         string  `json:"status"`
			CodeBytes      int     `json:"code_bytes"`
			HitCount       int64   `json:"hit_count"`
			AbstainCount   int64   `json:"abstain_count"`
			FailCount      int64   `json:"fail_count"`
			AvgLatencyMs   float64 `json:"avg_latency_ms"`
			TokensSavedEst int64   `json:"tokens_saved_est"`
		} `json:"reflexes"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return "条件反射数据解析失败。", err
	}
	if len(out.Reflexes) == 0 {
		return "暂无已编译条件反射。发 /compile <配方名> 可开始编译。", nil
	}
	lines := []string{fmt.Sprintf("⚡ 条件反射中心（动作 %d 个 · 认知专家 %d 个 · v2.1）", len(out.Reflexes), out.CognitiveCount)}
	for _, r := range out.Reflexes {
		lines = append(lines, fmt.Sprintf(
			"• %s v%d [%s · %dB]\n  命中 %d / 弃权 %d / 异常 %d · 均耗 %.0fms · 省约 %d tok",
			r.Slug, r.Version, r.Status, r.CodeBytes,
			r.HitCount, r.AbstainCount, r.FailCount, r.AvgLatencyMs, r.TokensSavedEst,
		))
	}
	lines = append(lines, "\n指令：/compile <配方名> | /heal <反射名> | /expert")
	return strings.Join(lines, "\n"), nil
}

func (c *Client) formatExperts() (string, error) {
	raw, err := c.daemonGet("/experts", 8*time.Second)
	if err != nil {
		return envelope.FormatPyramid("Experts unavailable", err.Error(), "Check xagent/experts"), err
	}
	var out struct {
		Count   int `json:"count"`
		Experts []struct {
			ExpertID   string `json:"expert_id"`
			Title      string `json:"title"`
			BooksCount int    `json:"books_count"`
		} `json:"experts"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return "专家列表解析失败。", err
	}
	if len(out.Experts) == 0 {
		return "当前未挂载任何只读认知专家包（xagent/experts）。", nil
	}
	lines := []string{fmt.Sprintf("🧠 只读认知反射专家（共 %d 个 · xagent/experts）", len(out.Experts))}
	for _, e := range out.Experts {
		lines = append(lines, fmt.Sprintf("• %s（%d 本书）— %s", e.ExpertID, e.BooksCount, truncateRunes(e.Title, 44)))
	}
	lines = append(lines, "\n用法：/expert <专家ID> <要分析的内容>")
	return strings.Join(lines, "\n"), nil
}

func (c *Client) runExpertCmd(expertID, scenario string) (string, error) {
	raw, err := c.daemonPost("/experts/run", map[string]any{
		"expert_id": expertID,
		"text":      scenario,
		"mode":      "auto",
	}, 12*time.Second)
	if err != nil {
		return fmt.Sprintf("专家 %s 分析失败：%s", expertID, truncateRunes(err.Error(), 180)), err
	}
	var res struct {
		ExpertID    string         `json:"expert_id"`
		InvariantOk bool           `json:"invariant_ok"`
		LatencyMs   int64          `json:"latency_ms"`
		Analysis    map[string]any `json:"analysis"`
		OOB         []string       `json:"out_of_scope_boundaries"`
	}
	_ = json.Unmarshal(raw, &res)
	summary := fmt.Sprintf("🧠 %s 确定性分析（%dms · 不变量=%v）", res.ExpertID, res.LatencyMs, res.InvariantOk)
	for k, v := range res.Analysis {
		b, _ := json.Marshal(v)
		summary += fmt.Sprintf("\n• %s: %s", k, truncateRunes(string(b), 140))
	}
	if len(res.OOB) > 0 {
		summary += "\n⚠️ 范围提示：" + truncateRunes(res.OOB[0], 90)
	}
	return summary, nil
}

func (c *Client) compileReflexCmd(name string) (string, error) {
	raw, err := c.daemonPost("/reflexes/compile", map[string]any{"recipe_name": name}, 15*time.Second)
	if err != nil {
		return fmt.Sprintf("编译 %s 未通过门禁：%s", name, truncateRunes(err.Error(), 180)), err
	}
	var res struct {
		Slug    string `json:"slug"`
		Version int64  `json:"version"`
		Status  string `json:"status"`
	}
	_ = json.Unmarshal(raw, &res)
	return fmt.Sprintf("⚡ 已通过 5 道门禁并编译条件反射「%s」v%d（状态：%s）。", res.Slug, res.Version, res.Status), nil
}

func (c *Client) healReflexCmd(slug string) (string, error) {
	raw, err := c.daemonPost("/reflexes/heal", map[string]any{"slug": slug, "use_agy": true}, 120*time.Second)
	if err != nil {
		return fmt.Sprintf("自愈 %s 未通过：%s", slug, truncateRunes(err.Error(), 180)), err
	}
	var res struct {
		FromVersion int64 `json:"from_version"`
		ToVersion   int64 `json:"to_version"`
	}
	_ = json.Unmarshal(raw, &res)
	return fmt.Sprintf("🩹 条件反射「%s」已完成自愈升级 v%d → v%d（全部老+新黄金用例通过）。", slug, res.FromVersion, res.ToVersion), nil
}
