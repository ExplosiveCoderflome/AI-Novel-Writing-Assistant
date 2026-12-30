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
	}
	return "", false, nil
}

func (c *Client) tryPlainReflexLookup(text string) (string, bool, error) {
	switch strings.TrimSpace(text) {
	case "条件反射", "反射列表", "已编译技能":
		msg, err := c.formatReflexes()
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
		Count    int `json:"count"`
		Reflexes []struct {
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
	lines := []string{fmt.Sprintf("⚡ 条件反射中心（共 %d 个 · v2.0）", len(out.Reflexes))}
	for _, r := range out.Reflexes {
		lines = append(lines, fmt.Sprintf(
			"• %s v%d [%s · %dB]\n  命中 %d / 弃权 %d / 异常 %d · 均耗 %.0fms · 省约 %d tok",
			r.Slug, r.Version, r.Status, r.CodeBytes,
			r.HitCount, r.AbstainCount, r.FailCount, r.AvgLatencyMs, r.TokensSavedEst,
		))
	}
	lines = append(lines, "\n指令：/compile <配方名> | /heal <反射名>")
	return strings.Join(lines, "\n"), nil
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
	raw, err := c.daemonPost("/reflexes/heal", map[string]any{"slug": slug}, 20*time.Second)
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
