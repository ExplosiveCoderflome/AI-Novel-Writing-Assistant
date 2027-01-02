# 离线写作评测脚手架（writing-eval / D6）

## 目的

为 v1.0 D6 质量评测提供可重复的离线契约：在不调用真实外部模型、不伪造费用的前提下，验证正式写作链路的资料边界、硬约束传递、A–E 生产策略分流，以及 E01–E15 专属业务正反例。

## 适用范围

- 入口：`server/scripts/writing-eval/{run,compare,compare-modes,report,replay}.cjs`
- 策略与断言：`server/scripts/writing-eval/lib/`
- 样本：`server/tests/evaluations/fixtures/`（E01–E15）
- 回归：`server/tests/writingEvalHarness.test.js`

## 维护边界

- 离线模式必须保留 `executionMode: offline_mock_harness`、`liveModelVerified: false`、成本 `unknown`。
- 禁止用关键词表替代 AI 决策；评测断言只检查结构化契约、资料边界与业务入口结果。
- A–E 断言的是**规定流程是否真实执行**，不是五组正文必须写出不同句子。
- Mode E：`compare-modes` 必须把 Mode B 初稿经 `reuseDraftFromModeB` 传入，仅跑独立冷读与局部择修，并标记 `reusedFromModeB: true`；单独跑 Mode E 无上游初稿时必须标记 `reusedFromModeB: false`。全局 `promptRunner` / `resolveModel` / `directorNextArtifact.upsert` 替身须在 `finally` 幂等恢复。
- Mode E 的 `transportCallCount`/`stages` 只统计自身调用；复用自 Mode B 的写作调用放在 `inheritedCallsFromModeB`，不得并入自身计数。
- Mode E 优先 `d1_mini_cold_read`；目标章超过 1–10 时回退同一独立读者入口的 `cumulative_chapter_read` 单章冷读，并在报告中标明回退原因。
- E07 标题入口走 `setPromptRunnerStructuredInvokerForTests`，世界观入口走 LLM factory stream，并必须 `await onDone` 完成结构化解析/`postValidate`；两端都要有真实调用与硬约束送达证据，失败不得假通过。E10 须确认并持久化偏好，不得吞错或以夹具静态文案代替业务结果。
- E02 对照控制重 seed 前须先保存主运行 `receiptEvidence`（含 `mainMaterialFingerprint` / `capturedBeforeControlGroups`）；E05 故意重复收尾对照须真实执行 `intentional_repeat` 分支；`--inject-business-secret-leak` 为业务层零容忍负例开关。
- 真实模型对照、100 章连续测试与多人匿名盲读需单独预算授权，不能用离线通过宣称文学质量提升。

## 常用命令

```bash
cd server
node scripts/writing-eval/run.cjs --mode offline --case rain-mailbox --production-mode B
node scripts/writing-eval/run.cjs --mode offline --case all --production-mode B
node scripts/writing-eval/run.cjs --mode offline --case rain-mailbox --production-mode B --inject-business-secret-leak
node scripts/writing-eval/compare-modes.cjs --out ../../docs/evaluations/v1-blind-review-packet-template.md
```

## 作者在书内发起的模型盲选（#789）

工作台的「模型试写」和上述离线评测相互独立。作者主动保存当前分叉章末尾的原文、问题、创作语言和可选的路线取舍。新设题以保存当下为准，不能事后用最新稿冒充早期输入。重试只复制封存的出题材料，不向写手发送取舍、理由、其他候选、规划或后文。普通试演与写章不启动盲测。

- 服务端用 `model_audition` 内部快照保存每次试写，按作品、记录与版本核对。排除在正式版本、恢复、阅读记忆及创作决策查询之外。切换模型、保存偏好和采纳正文都不能由投票触发。
- 两位写手各限一次请求，作者确认每次输出上限。可选的独立试读分别只看前文与一份试写，引句逐字核对。显式目标不得回退，模型不符、超额、缺稿或中断不得产生有效对照。中断后不自动重发。多实例部署用试写的 7 分钟时限和 30 秒保存余量判断中断，不能用当前进程的启动时间判定其他实例已停止。
- 候选顺序在服务端随机产生，投票前只返回正文。私有调用不向公共 AI 实况、调试正文和调用历史附件发送试写文本，保留用量元数据。无报价时费用显示未知。盲选记录只表示偏好，不证明文学质量或后续已采用。
- 揭晓后可以独立选择是否采纳。只开放紧邻下一章内作者明确圈选、可唯一定位的原文，预览时呈现原文和所选版本。分叉章变化要求重新核对。采纳复用 D7 局部提案、锁定校验和撤回凭据，在同一事务中检查前文、章节顺序及记录版本并关联凭据。是否撤回以 D7 快照为准，删除试写不撤回已确认的正文。

## 相关页面

- [v1.0 开发计划 · D6](../../plans/v1.0-development-plan.md#eval)
- [前置工程七项验收](../../evaluations/v1-foundation-gate-checklist.md)
- [第六阶段交付就绪自查](../../evaluations/v1-stage6-delivery-readiness.md)
