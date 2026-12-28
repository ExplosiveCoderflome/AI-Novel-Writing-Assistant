# v1.0 前置工程（F0–F5）七项验收门槛自查报告

- **评估基线**：`origin/beta`（v0.9.10，`29e155a5`）之上依次完成第一阶段（PR #655）、第二阶段（PR #656）与第三阶段（`feat/v1-stage3-history-and-model-caps`）
- **自查性质**：离线确定性代码、隔离 SQLite、离线替身传输与静态门禁证据汇总；**未执行外部真实模型 API 调用与多人匿名盲读**，第 ⑥ 项按计划规则明确标为「待验（需单独授权真实模型预算与人工盲读）」。

## 七项验收汇总

| 编号 | 验收问题 | 当前结论 | 最小充分证据（可复查代码与测试） | 缺口与后续动作 |
|---|---|---|---|---|
| ① | **这次 AI 实际收到了什么** | **离线契约已通过** | - 逐次调用级回执与阶段防覆盖：`server/src/services/novel/runtime/chapterContextDeliveryReceipt.ts`<br>- Prompt 诊断去静默与脱敏告警：`server/src/prompting/diagnostics/promptRunnerDiagnostics.ts`<br>- 同章 `writer_draft` + `writer_extend` 实发捕获与回执差异回归：`server/tests/chapterInvocationReceipt.test.js`、`server/tests/promptRunnerDiagnostics.test.js` | 合入 `beta` 后在真实运行样本中抽查一次实发与回执对账 |
| ② | **作者的明确要求传到哪里** | **离线契约已通过** | - 六域只读门面与创作约束分级：`server/src/services/novel/context/`、`shared/types/novel/contextReader.ts`<br>- 统一禁区透传至标题、世界初稿与改书快照：`TitleGenerationService.ts`、`worldDraftGeneration.ts`、`bookEditAgent/snapshot.ts`<br>- 统一验收单次准备防缓存漂移：`server/src/services/novel/runtime/acceptance/cacheIdentity.ts`<br>- 回归验证：`server/tests/novelContextReaderSqlite.test.js`、`server/tests/novelProduction/acceptanceUnifiedPrep.test.js` | 第六阶段配合真实模型检验“传递”之后的“模型实际遵守率” |
| ③ | **角色此时知道什么** | **离线契约已通过** | - 四重视角隔离与截止边界：`server/src/services/novel/context/storyStateReader.ts`、`shared/types/novel/storyReadScope.ts`<br>- 历史快照 `revisionId` 严格隔离、缺失不冒充、分支零污染：`server/tests/storyReadScopeSqlite.test.js`<br>- 原文优先查证（近章全量 + 远期精确偏移回读）：`server/src/services/novel/context/proseEvidenceLookup.ts` | 第四阶段 D2 将用“父亲假死”六视角长程样本验证多节点演进 |
| ④ | **修改会影响哪些已有内容** | **离线契约已通过** | - 三层修改影响分析（派生失效 / 事实冲突原句引文 / 动机待复核）：`server/src/services/novel/context/changeImpactAnalyzer.ts`<br>- 200 章下游扫描、双时间线改第 5 章与撤回、绝不静默改写后文验证：`server/tests/storyReadScopeSqlite.test.js`<br>- 四处核心超大文件已按职责拆分（`snapshot.ts` 334 行、`chapterChangeReport.ts` 357 行、`shared/types/novel.ts` 813 行、`ChapterEditorShell.tsx` 1,228 行） | 第五阶段 D7 将接入实际多轮二稿与局部采纳/整批撤回界面闭环 |
| ⑤ | **调用为什么发生，花了多少** | **离线契约已通过** | - 逐次调用阶段、触发原因、备用尝试与缓存命中追踪：`chapterContextDeliveryReceipt.ts`、`acceptanceUnifiedPrep.test.js`<br>- 生效配置摘要（`authMode` / 协议 / 预算来源 / fallback 状态）：`server/src/llm/modelCapabilities.ts`<br>- 章节执行计划预算与调用次数硬守卫 + `replayFingerprint`：`server/src/services/novel/runtime/executionPlanGuard.ts`、`server/tests/modelCapabilitiesAndExecutionPlan.test.js` | 真实模型定价缺失场景继续标 `unknown`，不伪造费用 |
| ⑥ | **改完后小说质量有没有提高** | **待验（离线框架 Batch 5 已加深）** | - 离线评测入口与 E01–E15 全量样本、A–E 五模式真实流程分流、逐次硬约束断言与专属业务正反例：`server/scripts/writing-eval/{run,compare,compare-modes,report,replay}.cjs`、`server/scripts/writing-eval/lib/`、`docs/evaluations/v1-stage1-quality-report.md`、`server/tests/writingEvalHarness.test.js`<br>- 离线仍保留 `offline_mock_harness` / `liveModelVerified: false` 与成本 `unknown`；Mode E 已接入 D1-mini（超范围回退 cumulative 单章冷读），不再硬编码读者“未测” | **需单独获得预算授权后**，执行 15 样本真实模型对照（A–E 组）、100 章长程连续测试与多人匿名盲读；在获得实测结果前不宣称文学质量提升 |
| ⑦ | **换模型要改多少业务代码** | **离线契约已通过** | - 集中能力解析与可扩展适配器注册：`server/src/llm/modelCapabilities.ts`（云端/中转/本地未知不伪报支持，默认关闭冷却降级链）<br>- 模拟接入 500 万上下文新厂商 `future-5m-studio` 零业务代码修改回归：`server/tests/modelCapabilitiesAndExecutionPlan.test.js` | 后续若新增协议级特殊参数（如厂商私有思考开关），集中收口在 `server/src/llm/` |

## 横向静态治理现状

- `node server/scripts/quality/check-code-policy.cjs`：已覆盖全部 1,691 个服务端 TypeScript 文件，新增超过 1,300 行的源码文件自动拦截（仅历史存量 `services/world/worldStructure.ts` 单列基线）。
- `server/tests/prompting-governance.test.js`：已锁定 14 项存量空转 `semanticRetryPolicy` 基线（#578/#566），新增声明 `semanticRetryPolicy` 却缺失 `postValidate` 的 Prompt 资产自动拦截。

## 阶段转入结论

- 前置工程（F0–F5）离线契约与工程边界（①–⑤、⑦）均已具备可复查代码与自动化测试证据，**停止无针对性的通用底层重构**，转入**第四阶段（D2 全书理解 → D1 独立 AI 读者与读感曲线 → D3 作者偏好理解）**。
- 第 ⑥ 项（真实模型调用与匿名盲读）保留为正式发布前必须通过的硬性质量门槛，待获得预算授权后结合 D1-mini 与 D6 评测体系统一执行。
