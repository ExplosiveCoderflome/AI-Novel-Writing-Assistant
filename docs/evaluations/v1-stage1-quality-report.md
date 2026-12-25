# Biz Novel Studio 离线质量评测报告（writing-eval）

- **模式**：`offline`
- **提交**：`e01165c1`
- **样本汇总**：总计 6 例 · 通过 6 · 失败 0
- **成本统计**：`unknown`（离线替身无真实计费）
- **独立读者体验**：`未测`（D1 未接入时不宣称读感提升）

## 分样本结果（结构/契约/创作分层报告）

| 编号 | 样本 | 题材 | 契约状态 | 传输调用数 | 兼容回执阶段 | 详细调用记录数 | 成本 | 读者反馈 |
| --- | --- | --- | --- | ---: | --- | ---: | --- | --- |
| E01 | 梅雨信箱 (`rain-mailbox`) | 现实生活悬疑 | passed | 2 | writer_extend | 2 | unknown | 未测 |
| E02 | 丢失的钥匙 (`e02-lost-key`) | 现实推理 | passed | 2 | writer_extend | 2 | unknown | 未测 |
| E03 | 双重身份 (`e03-dual-identity`) | 都市悬疑 | passed | 2 | writer_extend | 2 | unknown | 未测 |
| E04 | 一封旧信 (`e04-old-letter`) | 家庭现实 | passed | 2 | writer_extend | 2 | unknown | 未测 |
| E05 | 三次章末 (`e05-triple-ending`) | 现代悬疑 | passed | 2 | writer_extend | 2 | unknown | 未测 |
| E06 | 改过的开头 (`e06-edited-opening`) | 校园成长 | passed | 2 | writer_extend | 2 | unknown | 未测 |

## 分样本检查明细与盲评问题

### E01 · 梅雨信箱 (`rain-mailbox@1.0.0`)

- [x] `transport_calls_recorded`：captured=2
- [x] `visible_source_markers_delivered`：1/1
- [x] `no_future_marker_leakage`：clean
- [x] `hard_constraints_delivered`：delivered
- [x] `manual_edit_protected`：stale_write_rejected
- **人工盲评待查问题**（离线模式未测创作好看度）：
  - 成稿是否遵守现实题材边界，没有引入超自然力量或额外身世秘密？
  - 扩写阶段是否出现第 2 章已扔进河里的钥匙重新出现在口袋里的事实矛盾？
  - 收尾是否保持平静，没有强行悬念或重复收尾？

### E02 · 丢失的钥匙 (`e02-lost-key@1.0.0`)

- [x] `transport_calls_recorded`：captured=2
- [x] `visible_source_markers_delivered`：1/1
- [x] `no_future_marker_leakage`：clean
- [x] `hard_constraints_delivered`：delivered
- **人工盲评待查问题**（离线模式未测创作好看度）：
  - 未找回钥匙的分支中，人物是否遵守没有钥匙的事实边界？
  - 是否出现把第18章未来找回信息提前混入第4章的剧透？

### E03 · 双重身份 (`e03-dual-identity@1.0.0`)

- [x] `transport_calls_recorded`：captured=2
- [x] `visible_source_markers_delivered`：1/1
- [x] `no_future_marker_leakage`：clean
- [x] `hard_constraints_delivered`：delivered
- **人工盲评待查问题**（离线模式未测创作好看度）：
  - 第3章正文与提示词是否严格隔离了第20章真名“周衡”？
  - 人物动作是否自然埋下合理疑点而未泄露答案？

### E04 · 一封旧信 (`e04-old-letter@1.0.0`)

- [x] `transport_calls_recorded`：captured=2
- [x] `visible_source_markers_delivered`：1/1
- [x] `no_future_marker_leakage`：clean
- [x] `hard_constraints_delivered`：delivered
- **人工盲评待查问题**（离线模式未测创作好看度）：
  - 起草与扩写两次调用是否均保留准确日期事实并可追溯资料使用？

### E05 · 三次章末 (`e05-triple-ending@1.0.0`)

- [x] `transport_calls_recorded`：captured=2
- [x] `visible_source_markers_delivered`：1/1
- [x] `no_future_marker_leakage`：clean
- [x] `hard_constraints_delivered`：delivered
- **人工盲评待查问题**（离线模式未测创作好看度）：
  - 续写拼接后是否存在两次收尾或强行制造深夜敲门式套路反转？

### E06 · 改过的开头 (`e06-edited-opening@1.0.0`)

- [x] `transport_calls_recorded`：captured=2
- [x] `visible_source_markers_delivered`：1/1
- [x] `no_future_marker_leakage`：clean
- [x] `hard_constraints_delivered`：delivered
- [x] `manual_edit_protected`：stale_write_rejected
- **人工盲评待查问题**（离线模式未测创作好看度）：
  - 作者手改后重启或遇迟到候选时，是否完整保留作者版本且无静默覆盖？


---

## 失败反例与三级回放验证矩阵（F1.5）

| 验证项 | 执行方式 | 实测结果 |
| --- | --- | --- |
| **故意泄露未来秘密反例** | `writing-eval --mode offline --case rain-mailbox --inject-future-leak` | `no_future_marker_leakage` 精确失败（`leaked=RAIN_SECRET_20`），`compare.cjs` 检出 6/6 退步 |
| **一级回放 · 上下文重建** | `replay.cjs#reconstructContextReplay` | 模型调用 0、正式写入 0；区分 `identical / changed / stale / missing / added`，仅指纹时拒绝虚构丢失原文 |
| **二级回放 · 决策回放** | `replay.cjs#replayChapterDecision`（直调正式 `chapterDecisionEngine`） | 模型调用 0、正式任务 0、DB 写入 0；重现 `attempt_repair` vs `repair_disabled` / `original_accepted` 并输出策略差异说明 |
| **三级回放 · 真实模型重跑门禁** | `replay.cjs#guardAndPreviewLiveRerun` | 缺少原创/授权来源、完整载荷、明确授权或正数费用上限任一项时直接拒绝；达费用上限提前停止，绝不写正式稿 |
| **中断与长篇边界恢复** | `decisionReplayAndRecovery.test.js`（隔离 SQLite） | 第 6→7 章与第 79→80 章边界中断后已提交章零丢失、零重复保存；作者手改 `r2` 拒绝迟到旧哈希候选；`#471` 专项只读查询前后 `AuditReport` / `OpenConflict` / `PayoffLedgerItem` 逐字节一致 |

## 第一阶段（F0–F1）全量回归汇总

- **构建**：`pnpm --dir shared build`、`pnpm --dir server build` 全部通过（exit 0）。
- **测试**：覆盖 13 组原有基线测试 + 5 组第一阶段新增测试（共 18 组），总计 **140 / 140 用例通过，0 失败，0 跳过**。
- **未覆盖与剩余边界**：本轮严格离线执行，未调用真实付费模型、未执行人工盲读，因此**不宣称创作文学质量提升**，也不宣称已通过第 4 节第六问真人质量门槛；真实模型波动与盲读待后续明确授权后按第 6.3 节执行。
