# 项目开发 Wiki

本目录用于沉淀长期项目知识，帮助未来开发者和 AI Agent 理解项目为什么这样设计，以及后续应该如何维护。

Wiki 不记录单次提交改了什么，也不替代 release notes。它只记录跨阶段仍然有用的架构规则、工作流边界、运行协议、调试经验和产品设计依据。

## 使用方式

- 先从本页找到相关主题，再进入对应分类页面。
- 如果页面内容来自历史计划、设计文档或检查点，保留来源链接，不搬空原文档。
- 如果一次开发澄清了长期规则，应更新对应 Wiki；如果只是小改动或发布流水账，不写 Wiki。
- 新页面默认使用 [entry-template.md](./entry-template.md) 的结构。

## 目录

### 开发计划

- [v1.0 开发计划](../plans/v1.0-development-plan.md) · [第一阶段开工单](../plans/v1.0-development-plan.md#start) · [前置工程七项验收](../plans/v1.0-development-plan.md#gate) · [八个创作方向](../plans/v1.0-development-plan.md#product)

### Architecture

- [模块边界与文档治理](./architecture/module-boundaries.md)
- [服务端轻量契约与执行装配边界](./architecture/server-lightweight-dependency-boundaries.md)
- [自动导演新内核事实层边界](./architecture/director-next-fact-layer.md)
- [V2 创作工作台只读聚合、增量刷新与按章正文边界](./architecture/director-workspace-read-boundary.md)
- [正文生产内核运行进度、提交与恢复](./architecture/production-kernel-persistence.md)
- [当前模型选择与厂商默认模型边界](./architecture/model-selection.md)
- [配置项归属与可见性规范](./architecture/configuration-conventions.md)
- [界面语言与创作内容边界](./architecture/i18n-boundaries.md)
- [API 访问令牌边界](./architecture/access-token-boundary.md)
- [桌面端局域网 Web 运行契约](./architecture/desktop-lan-web-runtime.md)
- [诊断上报、隐私脱敏与本地导出契约](./architecture/diagnostics-and-telemetry-contract.md)
- [独立大纲工作台边界](./architecture/outline-workbench.md)
- [Agent 入口归属与收口规则](./architecture/agent-entrypoints-ownership.md)

### Workflows

- [匿名 Demo 的访客沙盒与发布边界](./workflows/demo-sandbox-runtime.md)
- [自动导演 Runtime 与恢复边界](./workflows/auto-director-runtime.md)
- [角色姓名、曾用名与按章身份](./workflows/character-name-identity.md)
- [自动导演外部通知与动作边界](./workflows/auto-director-channels.md)
- [简易创作模式](./product/simple-creation-mode.md)
- [章节生产链路](./workflows/chapter-production-chain.md)
- [章节检查重试策略](./workflows/chapter-review-retry-policy.md)
- [人工正文保存与时间线版本边界](./workflows/manual-chapter-timeline.md)
- [小说 AI 用量与调用日志边界](./workflows/novel-ai-usage.md)
- [读者体验合同](./workflows/reader-experience-contract.md)
- [个人创作记忆与跨书偏好继承边界](./workflows/personal-author-writing-memory.md)
- [Payoff Ledger 来源与同步合同](./workflows/payoff-ledger-contract.md)
- [页面卷章细纲与写作合同同步](./workflows/page-chapter-writing-contract.md)
- [角色资源账本工作流](./workflows/character-resource-ledger.md)
- [导演 V2 角色延后补全](./workflows/director-v2-character-enrichment.md)
- [导演 V2 正文人物候选与运行模式](./workflows/director-v2-character-candidates.md)
- [导演 V2 角色计划出场与正文出场](./workflows/director-v2-character-appearances.md)
- [通用角色主体与跨来源角色对话](./workflows/universal-character-conversation.md)
- [拆书工作流](./workflows/book-analysis-workflow.md)
- [图片生成确认与统一运行时](./workflows/image-generation-confirmation-runtime.md)
- [Creative Hub 边界](./workflows/creative-hub-boundary.md)
- [V2 导演对话式开书向导](./workflows/director-v2-book-opening-agent.md)
- [V2 导演台全书规划契约、三层世界边界与统一运行机制](./workflows/director-v2-full-book-planning-contract.md)

### Prompts

- [Prompt Registry 与结构化输出](./prompts/prompt-registry-and-structured-output.md)
- [结构化 AI 决策与确定性归一化边界](./prompts/structured-decision-authority.md)
- [平台写法配置与正文 Prompt 可编辑合同](./prompts/platform-writing-profiles.md)

### RAG

- [知识库与上下文组装](./rag/knowledge-and-context-assembly.md)

### Debugging

- [重复故障模式与排查路径](./debugging/recurring-failure-modes.md)
- [数据库 Schema 与迁移漂移](./debugging/database-migration-drift.md)
- [服务端测试的进程与数据库隔离](./debugging/server-test-isolation.md)
- [模型流并发与超时生命周期](./debugging/llm-stream-lifecycle.md)
- [模型服务错误说明](./debugging/model-service-error-messages.md)
- [服务端质量门禁与验证范围](./debugging/server-quality-gate.md)
- [离线写作评测脚手架（writing-eval / D6）](./debugging/writing-eval-harness.md)
- [本地数据与版本控制边界](./debugging/local-data-and-version-control.md)

### Product

- [产品 UI 总体设计系统](../design/product-ui-design-system.md)
- [手机快捷终端](./product/mobile-quick-terminal.md)
- [作者主导的辅助创作](./product/author-led-assisted-writing.md)

- [新手优先与整本小说完成原则](./product/beginner-first-novel-completion.md)
- [工作台状态表达与下一步合同](./product/workspace-status-expression.md)

## 写作边界

Wiki 应写：

- 长期架构决策和原因。
- 自动导演、章节生产、Creative Hub、Prompt、RAG、任务状态等核心链路的边界。
- 可重复使用的调试结论和排查路径。
- 新手优先、整本完成、低认知负担等产品原则如何影响实现。

Wiki 不应写：

- 单次提交的文件修改清单。
- 临时 TODO。
- 发布说明复制。
- 很快会废弃的实现细节。
- 只描述“本次改了什么”的流水账。

## 与其他 docs 目录的关系

- `docs/wiki/`：稳定知识和原因。
- `docs/plans/`：仍有执行价值的方案和任务拆解。
- `docs/checkpoints/`：阶段性进度、迁移里程碑和审计记录。
- `docs/design/`：系统设计、领域模型和产品机制。
- `docs/releases/`：用户可见更新历史。
- `README.md`：对外入口和最新公开摘要。
