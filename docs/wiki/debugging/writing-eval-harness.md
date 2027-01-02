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

### 本书的试写小结与更正

- 统计限定在当前作品的试写记录。作者出题时可标记想比较的写作任务，旧题默认归入场景续写。按实际厂商和模型汇总，同一题重试计入多次选择，同时展示不同题目数。有效样本只包括同题、同预算、两次写作都完成且实际目标符合预期的原题盲选。跳过、失败、未揭晓、改票和撤票均单独计数。平局和都不满意分开。
- 揭晓后只改备注、理由或补记费用，不改变原投票资格。更改投票后不能恢复为盲选。采纳和撤回根据二稿凭据另计，重新采纳时保留之前已撤回的版本。凭据缺失时不推断结果。
- 总用量覆盖已结束原题的写作、独立试读和失败请求。实际改稿分钟数和账单金额由作者自报，不从请求时长或页面停留时间推算。费用不跨币种相加，只有所有已结束的原题都有同币种账单、凭据完整且有保留的采纳时才计算每次保留采纳的平均费用。
- 「稍后再试」只把本条记录置于本书历史前列，不改变投票、采纳或预算，也不自动发起调用。新建的试写不继承标记。
- 作者补充后文线索时保留原前文，另存新的创作要求。只发送核对过的前文与新要求，不读取当前全书。此类试写及其重试始终单列，不能计入原题成绩。统计接口只返回聚合数据，不能带出候选、问题、理由或待盲选的模型信息。调整写作模型须由作者进入设置并保存。

### 本书的模型组合推荐

- 仅比较作者在本书明确标记的写作任务。同一任务、同一对实际写手和同一输出上限下，至少有三道不同原题才能请求推荐。以发送的前文、问题及创作语言识别同题，调换甲乙顺序不会改变归属。重复投票一致时只计一次，矛盾时单列。手动改票、撤票、跳过、补充线索及失败不提供推荐证据。
- 候选必须仍在可选目录内。盲选依据需要严格过半的胜场。采纳依据需要严格过半的保留采纳题数，且保留数和盲选胜场均高于对手。平局和都不满意不能算作获胜。门槛是首版的样本保护措施，不表示统计显著。实际建议由已注册的规划 Prompt 按结构化契约给出，可以保留意见。只核验任务、匿名编号及所引用的事实，不对正文作二次判断。
- 展开小结只读取本地证据。作者核对当前规划模型并确认后，最多发起一次请求，无自动重试或备用切换。每项任务按不同原题数取最多八组对照，包含其中没有明显优势的对照。只为入选的对照和模型分配匿名编号，避免其他记录使已生成的建议失效。只发送任务、匿名模型编号及汇总数字。禁止提供模型名称、书名、题目、候选、备注和原文，也不把整轮金额或改稿时间分摊给单个模型。
- 通过内部快照保存本书最近一次有效建议，仅保存证据版本、匿名结果和生成时间。投票、采纳、撤回、可用目录等影响证据时旧建议失效。作者可在对应任务的试写设置中选用建议组合，再核对并确认发送。全站写作模型仍须在系统设置中另行保存。试写数据不推断规划或审阅能力。

## 相关页面

- [v1.0 开发计划 · D6](../../plans/v1.0-development-plan.md#eval)
- [前置工程七项验收](../../evaluations/v1-foundation-gate-checklist.md)
- [第六阶段交付就绪自查](../../evaluations/v1-stage6-delivery-readiness.md)
