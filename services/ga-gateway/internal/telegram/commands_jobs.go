package telegram

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/generalagent/ga-gateway/internal/envelope"
)

func (c *Client) tryPlainJobLookup(text string) (string, bool, error) {
	trimmed := strings.TrimSpace(text)
	switch trimmed {
	case "定时任务", "周期任务", "后台任务", "定期任务", "查任务", "有哪些任务":
		return c.formatJobsOverview("")
	}
	for _, prefix := range []string{"查任务 ", "查任务：", "查任务:", "定时任务 ", "定时任务：", "定时任务:", "周期任务 ", "周期任务：", "周期任务:"} {
		if strings.HasPrefix(trimmed, prefix) {
			q := strings.TrimSpace(strings.TrimPrefix(trimmed, prefix))
			return c.formatJobsOverview(q)
		}
	}
	return "", false, nil
}

func (c *Client) formatJobsOverview(q string) (string, bool, error) {
	path := "/jobs"
	trimmed := strings.TrimSpace(q)
	if trimmed != "" {
		path = "/jobs?q=" + url.QueryEscape(trimmed)
	}
	raw, err := c.daemonGet(path, 6*time.Second)
	if err != nil {
		return envelope.FormatPyramid("Jobs unavailable", err.Error(), "Check ga-daemon"), true, err
	}
	var ov struct {
		ScheduledCount int `json:"scheduled_count"`
		LoopsCount     int `json:"loops_count"`
		ScheduledJobs  []struct {
			ID           string `json:"id"`
			TitleZH      string `json:"title_zh"`
			CadenceHuman string `json:"cadence_human"`
			LastStatus   string `json:"last_status"`
			LatestRun    *struct {
				Summary string `json:"summary"`
			} `json:"latest_run"`
		} `json:"scheduled_jobs"`
		BackgroundLoops []struct {
			ID           string `json:"id"`
			Process      string `json:"process"`
			TitleZH      string `json:"title_zh"`
			CadenceHuman string `json:"cadence_human"`
			Status       string `json:"status"`
			LiveResultZH string `json:"live_result_zh"`
		} `json:"background_loops"`
	}
	if err := json.Unmarshal(raw, &ov); err != nil {
		return envelope.FormatPyramid("Invalid jobs payload", err.Error(), "Check ga-daemon"), true, err
	}

	if trimmed != "" {
		total := len(ov.ScheduledJobs) + len(ov.BackgroundLoops)
		if total == 0 {
			return fmt.Sprintf("没找到和「%s」相关的定时任务或后台循环。\n发「定时任务」查看全部任务。", trimmed), true, nil
		}
		targetID := ""
		var others []string
		for _, j := range ov.ScheduledJobs {
			if strings.EqualFold(j.ID, trimmed) {
				targetID = j.ID
				break
			}
		}
		if targetID == "" && len(ov.ScheduledJobs) > 0 {
			targetID = ov.ScheduledJobs[0].ID
		} else if targetID == "" && len(ov.BackgroundLoops) > 0 {
			targetID = ov.BackgroundLoops[0].ID
		}
		for _, j := range ov.ScheduledJobs {
			if j.ID != targetID {
				others = append(others, j.ID)
			}
		}
		for _, l := range ov.BackgroundLoops {
			if l.ID != targetID {
				others = append(others, l.ID)
			}
		}
		return c.formatJobDetail(targetID, others)
	}

	lines := []string{fmt.Sprintf("⏱️ 周期性任务总览（定时任务 %d 项 · 后台循环 %d 项）", ov.ScheduledCount, ov.LoopsCount)}
	if len(ov.ScheduledJobs) > 0 {
		lines = append(lines, "\n⏰ 定时任务：")
		for _, j := range ov.ScheduledJobs {
			sum := ""
			if j.LatestRun != nil && j.LatestRun.Summary != "" {
				sum = " — " + truncateRunes(j.LatestRun.Summary, 40)
			}
			lines = append(lines, fmt.Sprintf("  • %s（%s｜%s｜%s）%s\n    ID: %s", j.TitleZH, j.CadenceHuman, j.LastStatus, "定时", sum, j.ID))
		}
	}
	if len(ov.BackgroundLoops) > 0 {
		lines = append(lines, "\n🔄 后台常驻循环：")
		for _, l := range ov.BackgroundLoops {
			lines = append(lines, fmt.Sprintf("  • %s（%s｜%s｜%s）", l.TitleZH, l.CadenceHuman, l.Status, truncateRunes(l.LiveResultZH, 36)))
		}
	}
	lines = append(lines, "\n💡 发「查任务 关键词或ID」（如：查任务 备份 / 查任务 daily-supply-chain-guard）查看具体跑什么与最近结果。")
	return truncateRunes(strings.Join(lines, "\n"), 3800), true, nil
}

func (c *Client) formatJobDetail(id string, others []string) (string, bool, error) {
	raw, err := c.daemonGet("/jobs/detail?limit=5&id="+url.QueryEscape(id), 6*time.Second)
	if err != nil {
		return envelope.FormatPyramid("Job detail unavailable", err.Error(), "Check job id"), true, err
	}
	var d struct {
		KindType       string `json:"kind_type"`
		ID             string `json:"id"`
		Process        string `json:"process"`
		TitleZH        string `json:"title_zh"`
		CadenceHuman   string `json:"cadence_human"`
		Status         string `json:"status"`
		LastStatus     string `json:"last_status"`
		WhatItRunsZH   string `json:"what_it_runs_zh"`
		ScriptOrModule string `json:"script_or_module"`
		LiveResultZH   string `json:"live_result_zh"`
		Runs           []struct {
			StartedAt     string `json:"started_at"`
			DurationMs    int64  `json:"duration_ms"`
			TriggerSource string `json:"trigger_source"`
			Status        string `json:"status"`
			Summary       string `json:"summary"`
			Result        any    `json:"result"`
		} `json:"runs"`
	}
	if err := json.Unmarshal(raw, &d); err != nil {
		return envelope.FormatPyramid("Invalid job detail payload", err.Error(), "Check ga-daemon"), true, err
	}
	st := d.LastStatus
	if st == "" {
		st = d.Status
	}
	lines := []string{
		fmt.Sprintf("🔎 %s（%s）", d.TitleZH, d.ID),
		fmt.Sprintf("频率：%s | 状态：%s | 入口：%s", d.CadenceHuman, st, d.ScriptOrModule),
		fmt.Sprintf("具体运行内容：%s", d.WhatItRunsZH),
	}
	if d.KindType == "loop" && d.LiveResultZH != "" {
		lines = append(lines, fmt.Sprintf("当前状态：%s", d.LiveResultZH))
	} else if len(d.Runs) == 0 {
		lines = append(lines, "最近运行结果：暂无历史记录。")
	} else {
		lines = append(lines, fmt.Sprintf("\n最近 %d 次运行结果：", len(d.Runs)))
		for _, r := range d.Runs {
			ts := truncateRunes(r.StartedAt, 19)
			lines = append(lines, fmt.Sprintf("- [%s｜%dms｜%s] %s", ts, r.DurationMs, r.Status, r.Summary))
			if r.Result != nil {
				if rawRes, mErr := json.Marshal(r.Result); mErr == nil && len(rawRes) > 2 && len(lines) <= 10 {
					lines = append(lines, "  结果预览："+truncateRunes(string(rawRes), 200))
				}
			}
		}
	}
	if len(others) > 0 {
		if len(others) > 5 {
			others = others[:5]
		}
		lines = append(lines, "\n其他匹配任务："+strings.Join(others, ", "))
	}
	return truncateRunes(strings.Join(lines, "\n"), 3600), true, nil
}
