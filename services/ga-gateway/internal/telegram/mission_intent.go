package telegram

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/generalagent/ga-gateway/internal/envelope"
)

type classifyResponse struct {
	IsMission      bool    `json:"is_mission"`
	Blocked        bool    `json:"blocked"`
	Confidence     float64 `json:"confidence"`
	Worker         string  `json:"worker"`
	WorkspaceAlias string  `json:"workspace_alias"`
	WorkspaceMode  string  `json:"workspace_mode"`
	CleanPrompt    string  `json:"clean_prompt"`
	ReasonZh       string  `json:"reason_zh"`
	Reason         string  `json:"reason"`
	AutoExecute    bool    `json:"auto_execute"`
	NeedsConfirm   bool    `json:"needs_confirm"`
	ProposalID     string  `json:"proposal_id"`
}

func (c *Client) tryNaturalMissionDispatch(text string) (string, [][]InlineButton, bool, error) {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" || strings.HasPrefix(trimmed, "/") ||
		strings.HasPrefix(trimmed, "纯本地:") || strings.HasPrefix(trimmed, "纯本地：") {
		return "", nil, false, nil
	}
	raw, err := c.daemonPost("/missions/classify", map[string]any{"text": trimmed}, 10*time.Second)
	if err != nil {
		return "", nil, false, nil
	}
	var cls classifyResponse
	if err := json.Unmarshal(raw, &cls); err != nil {
		return "", nil, false, nil
	}
	if cls.Blocked {
		reason := cls.Reason
		if reason == "" {
			reason = "违反安全红线"
		}
		return fmt.Sprintf("🛡️ 已拦截（安全红线）：%s", truncateRunes(reason, 180)), nil, true, nil
	}
	if !cls.IsMission {
		return "", nil, false, nil
	}

	if cls.AutoExecute {
		prompt := cls.CleanPrompt
		if prompt == "" {
			prompt = trimmed
		}
		runRaw, err := c.daemonPost("/missions/run", map[string]any{
			"prompt":          prompt,
			"worker":          cls.Worker,
			"workspace_alias": cls.WorkspaceAlias,
			"source":          "telegram_nl",
		}, 10*time.Second)
		if err != nil {
			return fmt.Sprintf("⚠️ 自动派单失败：%s", truncateRunes(err.Error(), 160)), nil, true, err
		}
		var out struct {
			Mission missionRecord `json:"mission"`
		}
		if err := json.Unmarshal(runRaw, &out); err != nil {
			return "", nil, true, err
		}
		wsTag := ""
		if cls.WorkspaceAlias != "" {
			wsTag = " · @" + cls.WorkspaceAlias
		}
		btns := [][]InlineButton{{{Text: "🛑 取消任务", CallbackData: "msn:cancel:" + out.Mission.ID}}}
		return fmt.Sprintf(
			"🚀 已识别为多步任务并自动派单 %s\n执行器：%s%s\n任务：%s\n中途会定时汇报进度，完成后自动推结果。",
			out.Mission.ID, out.Mission.Worker, wsTag, truncateRunes(out.Mission.Prompt, 120),
		), btns, true, nil
	}

	if cls.NeedsConfirm && cls.ProposalID != "" {
		wsTag := "隔离目录"
		if cls.WorkspaceAlias != "" {
			wsTag = "@" + cls.WorkspaceAlias
			if cls.WorkspaceMode != "" {
				wsTag += " (" + cls.WorkspaceMode + ")"
			}
		}
		reasonLine := ""
		if cls.ReasonZh != "" {
			reasonLine = "\n判断：" + cls.ReasonZh
		}
		msg := fmt.Sprintf(
			"🤔 这看起来像一个多步交付任务，要派给后台执行吗？\n执行器：%s | 工作区：%s%s\n内容：%s",
			cls.Worker, wsTag, reasonLine, truncateRunes(cls.CleanPrompt, 140),
		)
		btns := [][]InlineButton{{
			{Text: "🚀 立即执行", CallbackData: "msn:go:" + cls.ProposalID},
			{Text: "💬 普通聊天回答", CallbackData: "msn:chat:" + cls.ProposalID},
		}}
		return msg, btns, true, nil
	}
	return "", nil, false, nil
}

func (c *Client) scheduleRecipeCommand(name, cadence string) (string, bool, error) {
	if strings.TrimSpace(name) == "" {
		return "用法：/schedule <配方名> [daily|weekly|12h|hourly]\n（先发 /recipe 查看已有配方）", true, nil
	}
	if strings.TrimSpace(cadence) == "" {
		cadence = "daily"
	}
	raw, err := c.daemonPost("/recipes/schedule", map[string]any{
		"name":                   strings.TrimSpace(name),
		"cadence":                strings.TrimSpace(cadence),
		"auto_deliver_artifacts": true,
	}, 8*time.Second)
	if err != nil {
		return fmt.Sprintf("定时设置失败：%s", truncateRunes(err.Error(), 140)), true, err
	}
	var out struct {
		TargetID    string `json:"target_id"`
		CadenceSecs int64  `json:"cadence_secs"`
	}
	_ = json.Unmarshal(raw, &out)
	return fmt.Sprintf("⏰ 已把配方「%s」设为定时自动运行（%s · 每 %d 秒，避开 23:00–08:00），产物过脱敏后自动发到 Telegram。\n停用：/unschedule %s", name, out.TargetID, out.CadenceSecs, name), true, nil
}

func (c *Client) unscheduleRecipeCommand(name string) (string, bool, error) {
	if strings.TrimSpace(name) == "" {
		return "用法：/unschedule <配方名>", true, nil
	}
	raw, err := c.daemonPost("/recipes/unschedule", map[string]any{
		"name": strings.TrimSpace(name),
	}, 8*time.Second)
	if err != nil {
		return fmt.Sprintf("停用定时配方失败：%s", truncateRunes(err.Error(), 140)), true, err
	}
	var out struct {
		TargetID string `json:"target_id"`
	}
	_ = json.Unmarshal(raw, &out)
	return fmt.Sprintf("⏸️ 已归档停用定时配方「%s」（%s），历史运行记录已保留。", name, out.TargetID), true, nil
}

func (c *Client) handleMissionUxCallback(op, arg string, cb *CallbackQuery, env envelope.Envelope) (float64, envelope.Envelope, error) {
	switch op {
	case "cancel":
		msg, _, err := c.cancelMissionByID(arg)
		_ = c.AnswerCallbackQuery(cb.ID, "已提交取消指令")
		_ = c.SendToOwner(c.cfg.OwnerChatID, 0, msg)
		return 0, env, err
	case "diff":
		raw, err := c.daemonGet("/missions/diff?id="+url.QueryEscape(arg), 10*time.Second)
		if err != nil {
			_ = c.AnswerCallbackQuery(cb.ID, "读取代码改动失败")
			return 0, env, err
		}
		var d struct {
			MissionID    string   `json:"mission_id"`
			HasChanges   bool     `json:"has_changes"`
			ChangedFiles []string `json:"changed_files"`
			DiffSummary  string   `json:"diff_summary"`
			PatchPreview string   `json:"patch_preview"`
		}
		_ = json.Unmarshal(raw, &d)
		if !d.HasChanges {
			_ = c.AnswerCallbackQuery(cb.ID, "没有检测到代码改动")
			_ = c.SendToOwner(c.cfg.OwnerChatID, 0, fmt.Sprintf("任务 %s 的隔离工作区没有代码改动。", arg))
			return 0, env, nil
		}
		_ = c.AnswerCallbackQuery(cb.ID, "已获取改动摘要")
		text := fmt.Sprintf("🔍 %s 代码改动（%d 个文件）\n%s", arg, len(d.ChangedFiles), truncateRunes(d.DiffSummary, 280))
		btns := [][]InlineButton{{{Text: "🌿 导出本地分支", CallbackData: "msn:export:" + arg}}}
		_ = c.SendToOwnerWithButtons(c.cfg.OwnerChatID, 0, text, btns)
		return 0, env, nil
	case "export":
		raw, err := c.daemonPost("/missions/export-branch", map[string]any{"mission_id": arg}, 15*time.Second)
		if err != nil {
			_ = c.AnswerCallbackQuery(cb.ID, "导出分支被拦截或失败")
			_ = c.SendToOwner(c.cfg.OwnerChatID, 0, fmt.Sprintf("⚠️ 导出 %s 失败：%s", arg, truncateRunes(err.Error(), 180)))
			return 0, env, err
		}
		var ex struct {
			Branch       string `json:"branch"`
			CommitSHA    string `json:"commit_sha"`
			FilesChanged int    `json:"files_changed"`
		}
		_ = json.Unmarshal(raw, &ex)
		_ = c.AnswerCallbackQuery(cb.ID, "🌿 已导出："+ex.Branch)
		_ = c.SendToOwner(c.cfg.OwnerChatID, 0, fmt.Sprintf("🌿 已导出干净的本地分支：%s（提交 %s · %d 个文件）\n未碰 main/beta，也未推送远端。", ex.Branch, ex.CommitSHA, ex.FilesChanged))
		return 0, env, nil
	case "go":
		raw, err := c.daemonPost("/missions/confirm", map[string]any{"proposal_id": arg, "action": "execute"}, 10*time.Second)
		if err != nil {
			_ = c.AnswerCallbackQuery(cb.ID, "提案已过期或启动失败")
			_ = c.SendToOwner(c.cfg.OwnerChatID, 0, fmt.Sprintf("⚠️ 无法启动任务：%s", truncateRunes(err.Error(), 160)))
			return 0, env, err
		}
		var out struct {
			Mission missionRecord `json:"mission"`
		}
		_ = json.Unmarshal(raw, &out)
		_ = c.AnswerCallbackQuery(cb.ID, "🚀 已启动 "+out.Mission.ID)
		btns := [][]InlineButton{{{Text: "🛑 取消任务", CallbackData: "msn:cancel:" + out.Mission.ID}}}
		_ = c.SendToOwnerWithButtons(c.cfg.OwnerChatID, 0, fmt.Sprintf("🚀 已启动多步任务 %s（%s），中途会汇报进度。", out.Mission.ID, out.Mission.Worker), btns)
		return 0, env, nil
	case "chat":
		raw, err := c.daemonPost("/missions/confirm", map[string]any{"proposal_id": arg, "action": "chat"}, 8*time.Second)
		if err != nil {
			_ = c.AnswerCallbackQuery(cb.ID, "提案已过期")
			return 0, env, err
		}
		var out struct {
			OriginalPrompt string `json:"original_prompt"`
		}
		_ = json.Unmarshal(raw, &out)
		_ = c.AnswerCallbackQuery(cb.ID, "💬 改为普通对话回答")
		replyRaw, rErr := c.daemonPost("/relay", map[string]any{
			"prompt":           out.OriginalPrompt,
			"thread_id":        "tg-owner-main",
			"require_presidio": true,
			"presidio_url":     "http://127.0.0.1:18791",
		}, 180*time.Second)
		if rErr != nil {
			_ = c.SendToOwner(c.cfg.OwnerChatID, 0, fmt.Sprintf("对话回复失败：%s", truncateRunes(rErr.Error(), 160)))
			return 0, env, rErr
		}
		var relayOut struct {
			RestoredReply string `json:"restored_reply"`
		}
		_ = json.Unmarshal(replyRaw, &relayOut)
		reply := strings.TrimSpace(relayOut.RestoredReply)
		if reply == "" {
			reply = "大脑已响应，但未返回文本。"
		}
		_ = c.SendToOwner(c.cfg.OwnerChatID, 0, truncateRunes(reply, envelope.MaxPyramidRunes))
		return 0, env, nil
	case "sched":
		msg, _, err := c.scheduleRecipeCommand(arg, "daily")
		_ = c.AnswerCallbackQuery(cb.ID, "⏰ 已设为每天自动运行")
		_ = c.SendToOwner(c.cfg.OwnerChatID, 0, msg)
		return 0, env, err
	}
	_ = c.AnswerCallbackQuery(cb.ID, "未知任务操作")
	return 0, env, nil
}
