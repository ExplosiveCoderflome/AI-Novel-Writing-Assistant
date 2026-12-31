package telegram

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/generalagent/ga-gateway/internal/envelope"
)

func (c *Client) handleCsaAuditCommand(arg string) (string, bool, error) {
	alias := strings.TrimSpace(strings.TrimPrefix(arg, "@"))
	if alias == "" {
		alias = "generalagent"
	}
	raw, err := c.daemonPost("/security/csa/audit", map[string]any{"alias": alias}, 10*time.Second)
	if err != nil {
		return envelope.FormatPyramid("白盒安全审计启动失败", err.Error(), "检查 /security/csa/status"), true, err
	}
	var resp struct {
		Accepted bool   `json:"accepted"`
		RunID    string `json:"run_id"`
		Alias    string `json:"alias"`
		Mode     string `json:"mode"`
	}
	if err := json.Unmarshal(raw, &resp); err != nil {
		return "已启动只读白盒审计。", true, nil
	}
	return fmt.Sprintf("🛡️ 已启动只读白盒安全审计（@%s · %s）\n模式：%s（纯被动，绝不改代码或主动发包）\n完成后会自动推送报告摘要与 Markdown 附件。", resp.Alias, resp.RunID, resp.Mode), true, nil
}

func (c *Client) handleCsaCallback(cb *CallbackQuery, env envelope.Envelope) (float64, envelope.Envelope, error) {
	data := strings.TrimSpace(cb.Data)
	var decision, approvalID string
	switch {
	case strings.HasPrefix(data, "csa:approve:"):
		decision = "approve"
		approvalID = strings.TrimPrefix(data, "csa:approve:")
	case strings.HasPrefix(data, "csa:reject:"):
		decision = "reject"
		approvalID = strings.TrimPrefix(data, "csa:reject:")
	default:
		_ = c.AnswerCallbackQuery(cb.ID, "未知审计审批操作")
		return 0, env, nil
	}
	if _, err := c.daemonPost("/security/csa/approve", map[string]any{
		"approval_id": approvalID,
		"decision":    decision,
	}, 10*time.Second); err != nil {
		_ = c.AnswerCallbackQuery(cb.ID, "处理失败: "+truncateRunes(err.Error(), 80))
		return 0, env, err
	}
	badge := "❌ 已拒绝主动靶场探测"
	if decision == "approve" {
		badge = "✅ 已批准并签发一次性 HMAC，正在执行"
	}
	_ = c.AnswerCallbackQuery(cb.ID, badge)
	if cb.Message != nil && cb.Message.Chat.ID == c.cfg.OwnerChatID {
		updated := strings.TrimSpace(cb.Message.Text) + "\n\n" + badge
		_ = c.EditOwnerMessageText(cb.Message.Chat.ID, cb.Message.MessageID, truncateRunes(updated, 1500))
	}
	return 0, env, nil
}
