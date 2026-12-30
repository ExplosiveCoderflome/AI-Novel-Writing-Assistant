package telegram

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/generalagent/ga-gateway/internal/envelope"
)

type brainProposal struct {
	ProposalID        string `json:"proposal_id"`
	ShortID           string `json:"short_id"`
	Kind              string `json:"kind"`
	KindZh            string `json:"kind_zh"`
	Title             string `json:"title"`
	Scope             string `json:"scope"`
	IncomingText      string `json:"incoming_text"`
	Reason            string `json:"reason"`
	WhyPausedZh       string `json:"why_paused_zh"`
	ProposalRationale string `json:"proposal_rationale"`
	SourceZh          string `json:"source_zh"`
	ConflictingGeneID string `json:"conflicting_gene_id"`
	ExistingText      string `json:"existing_text"`
	RecommendationZh  string `json:"recommendation_zh"`
	IsStale           bool   `json:"is_stale"`
	IsAdvisory        bool   `json:"is_advisory"`
}

type brainStatusPayload struct {
	OK               bool   `json:"ok"`
	Available        bool   `json:"available"`
	State            string `json:"state"`
	ManifestVersion  int    `json:"manifest_version"`
	GenesCount       int    `json:"genes_count"`
	StagingCount     int    `json:"staging_count"`
	PendingProposals int    `json:"pending_proposals"`
	StaleProposals   int    `json:"stale_proposals"`
	ConflictsFiles   int    `json:"conflicts_files"`
	Machines         []struct {
		Machine string `json:"machine"`
		LastAge string `json:"last_age"`
	} `json:"machines"`
	PeerAlerts []struct {
		Machine string `json:"machine"`
		Message string `json:"message"`
	} `json:"peer_alerts"`
	Proposals []brainProposal `json:"proposals"`
}

func (c *Client) tryPlainBrainLookup(text string) (string, bool, error) {
	switch strings.TrimSpace(text) {
	case "大脑状态", "技能进化", "待审提案", "大脑提案", "审查提案":
		return c.formatBrainStatusAndPushCard()
	}
	return "", false, nil
}

func (c *Client) fetchBrainStatus() (*brainStatusPayload, error) {
	raw, err := c.daemonGet("/brain/status", 15*time.Second)
	if err != nil {
		return nil, err
	}
	var st brainStatusPayload
	if err := json.Unmarshal(raw, &st); err != nil {
		return nil, err
	}
	return &st, nil
}

func (c *Client) buildProposalCard(p brainProposal, idx, total int) (string, [][]InlineButton) {
	stale := ""
	if p.IsStale {
		stale = " [已过期提示]"
	}
	approveLabel := "✅ 批准"
	if p.IsAdvisory {
		approveLabel = "✅ 确认知晓"
	}
	kindLabel := p.KindZh
	if strings.TrimSpace(kindLabel) == "" {
		kindLabel = p.Kind
	}
	lines := []string{fmt.Sprintf("🧠 大脑待审提案 %d/%d%s", idx+1, total, stale)}
	if strings.TrimSpace(p.RecommendationZh) != "" {
		lines = append(lines, "📌 "+p.RecommendationZh)
	}
	lines = append(lines, fmt.Sprintf("🏷️ 状态：%s | 作用范围：%s", kindLabel, p.Scope))
	if strings.TrimSpace(p.SourceZh) != "" {
		lines = append(lines, "📍 来源："+p.SourceZh)
	}
	if strings.TrimSpace(p.Title) != "" {
		lines = append(lines, "标题："+p.Title)
	}
	why := strings.TrimSpace(p.WhyPausedZh)
	if why == "" {
		why = strings.TrimSpace(p.Reason)
	}
	if why != "" {
		lines = append(lines, "⚠️ 暂停原因："+truncateRunes(why, 240))
	}
	if strings.TrimSpace(p.ConflictingGeneID) != "" {
		lines = append(lines, fmt.Sprintf("⚔️ 冲突旧规（%s）：%s", p.ConflictingGeneID, truncateRunes(p.ExistingText, 260)))
	}
	lines = append(lines, "📝 完整规则：\n"+truncateRunes(p.IncomingText, 900))
	if strings.TrimSpace(p.ProposalRationale) != "" {
		lines = append(lines, "🔎 触发实证："+truncateRunes(p.ProposalRationale, 260))
	}
	body := strings.Join(lines, "\n")
	row2 := []InlineButton{{Text: "⏳ 推迟7天", CallbackData: "br:d:" + p.ShortID}}
	if total > 1 {
		nextIdx := (idx + 1) % total
		row2 = append(row2, InlineButton{Text: "⏭️ 下一条", CallbackData: fmt.Sprintf("br:n:%d", nextIdx)})
	}
	rows := [][]InlineButton{
		{
			{Text: approveLabel, CallbackData: "br:a:" + p.ShortID},
			{Text: "❌ 拒绝", CallbackData: "br:r:" + p.ShortID},
		},
		row2,
	}
	return body, rows
}

func (c *Client) formatBrainStatusAndPushCard() (string, bool, error) {
	st, err := c.fetchBrainStatus()
	if err != nil {
		return envelope.FormatPyramid("Brain status unavailable", err.Error(), "Check ga-daemon"), true, err
	}
	if !st.Available {
		return "未检测到本机 my-agent-brain。", true, nil
	}
	var machParts []string
	for _, m := range st.Machines {
		machParts = append(machParts, fmt.Sprintf("%s(%s)", m.Machine, m.LastAge))
	}
	lines := []string{
		fmt.Sprintf("🧠 跨机大脑（my-agent-brain v%d）", st.ManifestVersion),
		fmt.Sprintf("基因库：%d 条 | 暂存池：%d 条 | 冲突文件：%d", st.GenesCount, st.StagingCount, st.ConflictsFiles),
		fmt.Sprintf("待审提案：%d 条（其中陈旧 %d 条）", st.PendingProposals, st.StaleProposals),
	}
	if len(machParts) > 0 {
		lines = append(lines, "三机同步："+strings.Join(machParts, " · "))
	}
	for _, a := range st.PeerAlerts {
		lines = append(lines, fmt.Sprintf("⚠️ 节点提醒 [%s]：%s", a.Machine, truncateRunes(a.Message, 100)))
	}
	if len(st.Proposals) > 0 {
		cardText, buttons := c.buildProposalCard(st.Proposals[0], 0, len(st.Proposals))
		_ = c.SendToOwnerWithButtons(c.cfg.OwnerChatID, 0, cardText, buttons)
		lines = append(lines, "\n已把第 1 条待审提案卡片发到下方，直接点按钮即可处理。")
	} else {
		lines = append(lines, "\n当前没有待审提案。")
	}
	return strings.Join(lines, "\n"), true, nil
}

func (c *Client) handleBrainCallback(cb *CallbackQuery, env envelope.Envelope) (float64, envelope.Envelope, error) {
	parts := strings.Split(strings.TrimSpace(cb.Data), ":")
	if len(parts) < 3 {
		_ = c.AnswerCallbackQuery(cb.ID, "未知提案操作")
		return 0, env, nil
	}
	op := parts[1]
	arg := parts[2]

	if op == "n" {
		idx, _ := strconv.Atoi(arg)
		st, err := c.fetchBrainStatus()
		if err != nil || len(st.Proposals) == 0 {
			_ = c.AnswerCallbackQuery(cb.ID, "没有更多待审提案")
			return 0, env, err
		}
		if idx < 0 {
			idx = 0
		}
		idx = idx % len(st.Proposals)
		cardText, buttons := c.buildProposalCard(st.Proposals[idx], idx, len(st.Proposals))
		_ = c.AnswerCallbackQuery(cb.ID, fmt.Sprintf("第 %d/%d 条提案", idx+1, len(st.Proposals)))
		_ = c.SendToOwnerWithButtons(c.cfg.OwnerChatID, 0, cardText, buttons)
		return 0, env, nil
	}

	var decision, badge string
	switch op {
	case "a":
		decision = "approve"
		badge = "✅ 已批准（或确认知晓）并同步"
	case "r":
		decision = "reject"
		badge = "❌ 已拒绝并记录"
	case "d":
		decision = "defer"
		badge = "⏳ 已推迟 7 天"
	default:
		_ = c.AnswerCallbackQuery(cb.ID, "未知提案操作")
		return 0, env, nil
	}

	if _, err := c.daemonPost("/brain/review", map[string]any{
		"proposal_id": arg,
		"decision":    decision,
	}, 30*time.Second); err != nil {
		_ = c.AnswerCallbackQuery(cb.ID, "处理失败: "+truncateRunes(err.Error(), 80))
		return 0, env, err
	}
	_ = c.AnswerCallbackQuery(cb.ID, badge)
	if cb.Message != nil && cb.Message.Chat.ID == c.cfg.OwnerChatID {
		updated := strings.TrimSpace(cb.Message.Text)
		if updated == "" {
			updated = "大脑待审提案 " + arg
		}
		updated += "\n\n" + badge
		_ = c.EditOwnerMessageText(cb.Message.Chat.ID, cb.Message.MessageID, truncateRunes(updated, 1800))
	}
	return 0, env, nil
}
