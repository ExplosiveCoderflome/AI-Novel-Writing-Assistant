# 模块边界与文档治理

## 背景

项目已经从单一写作助手扩展为包含 Web 前端、Express/Prisma 后端、桌面宿主、共享类型、Prompt Registry、自动导演、RAG、任务中心和章节生产链路的 monorepo。功能累积后，重复问题通常不是缺少代码，而是模块边界、状态事实源和文档职责不清。

如果继续把规则只写在计划文档或阶段检查点里，未来开发者和 AI Agent 会反复重新判断同一类问题：一个能力应该归哪个模块、能不能直接调用旧 service、应该写 release notes 还是 Wiki、长文件是否必须拆分。

## 决策

Wiki 记录稳定规则，计划和检查点保留历史语境。模块治理以“小说生产主链路”为核心：setup、planning、production、director、characters、state、export 等业务模块应逐步拥有清晰入口；横切基础设施应收敛到 prompting、RAG、LLM、db、runtime、events 等平台能力。

长文件拆分不是为了行数本身，而是为了把业务规则、应用编排、外部适配和 HTTP/API 映射分开。目录过密时，应建立有责任边界的下级模块，而不是继续堆同级文件。

### 子系统维护等级与最终决定权

新增能力或修改边界前，先按以下四级分类确认代码落点与决策权威（源码级盘点见 [v1.0 生产链路与数据归属基线](../../evaluations/v1-production-baseline.md)）：

| 维护等级 | 覆盖子系统 | 规则与决定权 |
| --- | --- | --- |
| **主动维护** | `app/director/`（除 `productionKernel/`）、`modules/director/`、`services/novel/production/`、`services/novel/runtime/`、`prompting/`、`llm/`、`platform/llm/`、`modules/timeline/`、`services/payoff/`、`services/novel/fact/`、`modules/novel/short-story/` | 新功能与架构演进主落点；长篇正文生成/修复/落库唯一权威为 `novelProductionOrchestrator + stage runner + ChapterRuntimeCoordinator + ChapterLifecycleService`，短篇独立走 `ShortStoryProductionService` |
| **兼容维护** | `services/novel/director/`（V1 导演）、`services/novel/workflow/`、旧门面 `NovelCoreService` / `NovelReviewService`、漫画与短剧模块 | 保持既有任务恢复与兼容门面可用，不承接 V2 或下一代主线新特性；新调用方须走 `NovelApplicationServices` 与统一编排 |
| **冻结维护** | `modules/production/`、`app/director/productionKernel/` | 2026-12-11 起冻结，`PRODUCTION_KERNEL_V2_CHAPTERS` 默认关闭；仅保留历史批次恢复兼容与 `modules/production/common/` 共用安全工具，严禁重启双轨长篇生产链 |
| **实验性能力** | 外部独立仓库 `ani-book-agent` 及默认关闭的受控特性开关 | 与主项目生产权威隔离，未经对照评测与明确授权不升格为默认主链 |

## 当前规则

- 根目录只保留入口说明、协作规则、路线图和工具链配置；长期知识进入 `docs/wiki/`。
- `docs/plans/` 保留执行方案，`docs/checkpoints/` 保留阶段记录，`docs/design/` 保留模块设计，`docs/releases/` 保留用户可见变化。
- 单个源码文件接近 1200 行时评估职责，超过 1300 行后扩展功能前必须先拆分。原职责内的局部纠错可以单独完成，避免把大范围迁移的回归风险带入小修复。如果职责混杂直接导致故障，应先分离相关职责。
- 目录超过 12 个 `.ts` 文件、同功能前缀超过 4 个文件、通用工具超过 300 行或被超过 3 个模块依赖时，审查职责归属与依赖方向。数字用于发现问题，拆分依据是可以独立维护的业务边界。已有独立职责时优先收进对应模块，通过稳定门面访问，避免只为压低计数新建目录或通用工具文件。
- 高优先级硬约束：控制入口可以不同，但正文生成与正文修复的业务执行链必须唯一；批量执行、自动导演、手动单章生成、手动单章修复不得各自维护独立实现。
- 任何新增的“会改正文”的入口，必须汇入 `novelProductionOrchestrator + stage runner + ChapterRuntimeCoordinator`。允许保留不同 transport、route、job 或前端流式形态，但不允许绕开统一 runtime 直接拥有 writer、patch repair、heavy repair、正文保存、资产同步或复审状态推进逻辑。
- `route`、`director`、`creative hub`、旧 `NovelCoreReviewService` 或其他 legacy service 都不能直接持有正文生成/修复实现；它们只能作为控制入口或薄门面，把执行委托给统一章节主链。
- 世界草稿生成只通过 Prompt Registry 中的 `world.draft.generate` 资产执行；世界 service 负责持久化、快照和 RAG 回写，不得保留平行的裸 LLM 或实验图式生成链路。
- 任何会改变章节正文的入口都必须触发最终 timeline finalization。模块边界顺序固定为：正文执行 runtime 产出最终正文，`ChapterTimelineFinalizationService` 基于最终正文写入 timeline checkpoint，随后才允许进入下一章、后台批次或自动导演继续步骤。
- `ChapterTimelineFinalizationService` 是 timeline 提交的应用服务边界。`routes`、`director`、`creative hub`、旧 review service、repair helper 和前端投影都不得直接拼接 `ChapterTimeAnchor`、`StoryTimelineEvent`、`TimelineHook` 或 `ChapterArtifactSyncCheckpoint` 写入规则。
- timeline 模块拥有事件、hook、时间锚点、约束、检测和提交 repository；章节 runtime 只通过 timeline 模块 facade 与 finalization service 协作。writer prompt 可以消费时间线上下文，但不能自己关闭 hook 或写 timeline 表。
- 修复路径和跳过路径不能绕过 finalization。修复通过后由修复 runtime 调用 finalization；最大修复次数耗尽但允许继续时，由批量/自动导演路径提交 degraded finalization；`replan_required` 仍保持阻塞，不用 degraded skip 吞掉。
- `server/src/services/novel/workflow/` 应只对外暴露 workflow 门面，内部继续向 `store`、`healing`、`projection`、`application` 收敛，外部模块不要深链到内部实现。
- checkpoint 恢复数据应通过共享 helper 组装，避免 `healing` 和 `application` 各自复制恢复逻辑。
- `server/src/services/novel/director` 应继续向 `commands`、`runtime`、`state`、`automation`、`projections`、`recovery`、`phases` 等责任边界收敛。
- `server/src/services/novel/director/` 根目录只保留稳定门面和兼容桥接。命令执行进入 `commands/`，任务状态进入 `state/`，事实摘要/运行投影/展示快照进入 `projections/`，恢复与回填进入 `recovery/`，阶段节点与阶段策略进入 `phases/`，接管/确认/候选/运行编排进入 `runtime/`，HTTP 映射进入 `http/`。
- `server/src/routes/` 只保留尚未迁移的传统 HTTP 入口。小说主链、自动导演、小说导出和世界设定的 HTTP 映射必须进入对应业务模块的 `http/` 目录，并由 `app.ts` 直接挂载模块入口；不要在 `routes/` 根目录保留 re-export shim。
- 小说业务应用入口应通过 `server/src/services/novel/application/` 的 capability 层组合。`NovelService` 只作为兼容 facade，路由和后台服务不得重新依赖完整 God Object。
- `ChapterRuntimeCoordinator` 是章节 runtime 的外部稳定门面；流编排、质量门禁、终稿定稿、pipeline 适配和 runtime package 构建只能在 `server/src/services/novel/runtime/` 内部模块中协作，外部不得深链到这些内部服务。
- 新增业务能力优先通过模块门面或 `index.ts` 暴露，不从外部深链到其他模块内部文件。
- 涉及自动导演、章节执行、Prompt、RAG、任务状态或前端投影的边界变化，应同步更新 Wiki 或模块 README。
- `modules/director` 的页面合同校验、写入许可和错误解释通过端口组合；业务适配器由 `app/director` 或章节生产准备层注入。运行仓储在创建和进入可执行状态时，先锁定小说行，再在同一事务核对角色改名占用；独立仓储的默认适配器也必须拒绝活动改名锁，不能把未注入业务适配器当作放行条件。错误解释只影响展示，不参与恢复决策。
- `runtime/artifactSync/contracts` 只导出内容版本、边界结果和类型合同，不能运行时重导出授权、恢复或抽取实现。需要人工修订写入授权的角色服务显式使用 `artifactSync/authorization`；状态和资源版本检查不能因读取合同而加载业务编排。
- 创作中枢是查询、诊断、执行记录和导航边界，不是小说生产器：服务端使用显式只读工具 allowlist，并按整个 action 拦截越界调用；`preview_pipeline_run`、`diff_chapter_patch` 等可能产生执行前置副作用的工具也不得放行。诊断分析使用空 `workflowTaskId`，不把查询写入导演任务分析记录。小说创建、资产生成、正文写入、补丁、整本流水线、恢复、重试、取消和自动导演命令必须从正式工作流进入。
- 完整 Agent 驱动小说应用保留在独立仓库 `https://github.com/ExplosiveCoderflome/ani-book-agent`。它拥有自己的 Agent Runtime、Markdown/YAML 创作工件和运行记录，不与主项目共享运行权威；创作中枢页面只提供跨设备可用的克隆与启动提示，不展示开发者机器路径。
- 任何数据回填、同步、抽取或索引刷新，必须只消费章节的稳定快照；在章节仍可能继续修复、重写或回退时，不允许把这类动作挂在热路径里。
- 任务快照、事实检查和恢复建议生成必须保持只读；`recover` 可以返回可恢复位置，但不能在轮询、预览或投影读取时写入 `run_resumed`、恢复提示或其他状态事件。需要记录恢复动作时，必须由显式执行/恢复流程来写入，而不是由读路径顺手写入。
- `novelEventBus` 只允许承载轻量领域通知。角色动力学同步、流水线快照、RAG 重索引、状态重算等重副作用必须进入持久队列或已有专用队列；事件 handler 不得直接执行这些服务。
- 小说导出属于独立业务模块：`server/src/modules/export/` 只负责读取现有小说生产数据、转换导出 DTO、生成 TXT/Markdown/JSON/分章 ZIP 内容和导出文件名。它不拥有小说、章节、角色、时间线或质量修复事实源，也不在导出过程中写回生产状态。ZIP 编码由模块的 infrastructure 适配器调用成熟归档库完成，等待输出结束后返回 Buffer，HTTP 层以 `application/zip` 原样发送；不要为了复用 ZIP 编码将桌面日志运行时与小说导出耦合，也不要在 shared 中维护自制 ZIP 格式实现。
- 时间线约束层属于独立业务模块：`server/src/modules/timeline/` 只管理时间线事件、章节时间锚点、钩子、约束和检测报告。它不替代 `StoryStateSnapshot`、`ConsistencyFact` 或 `CharacterTimeline`，也不直接调用章节 writer 改正文。
- 章节生成、Prompt Registry 和任务中心只能通过时间线模块 facade 获取时间线上下文或检测报告，不应在 writer、route 或 UI 中直接拼接 timeline 表查询规则。

## 示例

推荐做法：

- 自动导演新增可执行命令时，先确定它属于 command、runtime、automation、recovery 还是 projection，再放入对应模块。
- 章节生产链路新增质量检查时，先判断它属于热路径接收闸门、局部修复还是异步资产回灌。
- 章节生产新增时间线规则时，应先进入 timeline 模块的 policy、context、checker 或 extractor，而不是散落到 writer prompt 或章节服务分支里。
- 章节生产新增正文写入或正文修复入口时，应先接入 `ChapterRuntimeCoordinator`，再复用 `ChapterTimelineFinalizationService`；不能先写正文再由调用方自行决定是否补 timeline。
- 新文档如果解释长期规则，进入 `docs/wiki/`；如果只是某阶段实施清单，进入 `docs/plans/` 或 `docs/checkpoints/`。

禁止或不推荐做法：

- 在 `services/novel/director` 根目录继续添加多个 `novelDirector*` 同级文件来承载新子系统。
- 用 `helper`、`utils`、`shared` 这类泛名文件承载业务策略。
- 把 release notes 复制到 Wiki，或把 Wiki 写成一次提交的改动列表。
- 为了赶进度，在 `routes/`、`director/`、`creative hub/` 或旧 service 里复制一份章节 writer / repair pipeline，再让不同入口分别维护。
- 在 director、route 或 repair helper 中直接 `upsert ChapterTimeAnchor`、`create StoryTimelineEvent` 或 `update TimelineHook`，绕过 finalization service。

## 模型能力适配与章节执行计划守卫（F5 / 横向门禁）

- **集中能力解析（`server/src/llm/modelCapabilities.ts`）**：业务层仅声明所需能力（`ModelCapabilityRequirement`），由集中适配层解析云端/中转/本地模型的上下文窗口、输出额度、结构化输出、流式与缓存能力；未知目标必须保留 `"unknown"`，严禁伪报支持。新增模型/厂商只需注册能力适配器与路由配置，不得散落修改各创作业务模块。
- **路由预检与默认关闭的冷却降级**：路由保存前通过 `checkModelRouteCompatibility` 执行兼容性预检，通过 `buildEffectiveModelConfigSummary` 输出生效配置摘要；任务级降级链（`RouteFallbackHealthRegistry`）默认关闭（`enabled: false`），开启时才在连续失败触发冷却期后切换备用目标，不与显式用户选择互串。
- **策略与执行分离（`server/src/services/novel/runtime/executionPlanGuard.ts`）**：模型可提出结构化 `ChapterExecutionPlan`（如 `standard / lightweight` 规划深度与审校范围），但导演版本/代次隔离、作者定稿锁定、手写内容防覆写、预算上限与防模型自我扩权全部由确定性守卫校验并生成 `replayFingerprint`，标准与精简策略共用唯一章节生产链。
- **横向静态门禁**：`server/scripts/quality/check-code-policy.cjs` 拦截新增超过 1,300 行的服务端源码文件（历史存量单列）；`server/tests/prompting-governance.test.js` 拦截新增声明 `semanticRetryPolicy` 却缺失 `postValidate` 的空转 Prompt 资产。

## 失败模式

- 同一个状态在 task、runtime、seed payload、前端缓存中各自推断，导致 UI 展示和实际运行不一致。
- 一个旧 service 同时处理 HTTP 语义、工作流编排、数据库写入和 Prompt 输入拼装，后续修复只能继续加分支。
- 文档只留在阶段计划里，稳定规则难以被未来任务复用。
- 下一章上下文依赖的 timeline、hook、上一章尾段或任务单缺失：先查模块边界是否被绕过，尤其是正文写入后是否没有进入 `ChapterTimelineFinalizationService`。

排查时先找事实源和模块入口，再判断是否是边界缺失导致的重复实现。

## 相关模块

- `server/src/services/novel/director/`
- `server/src/services/novel/workflow/`
- `server/src/services/novel/runtime/`
- `server/src/services/novel/runtime/ChapterTimelineFinalizationService.ts`
- `server/src/services/novel/runtime/executionPlanGuard.ts`
- `server/src/llm/modelCapabilities.ts`
- `server/scripts/quality/check-code-policy.cjs`
- `server/src/modules/export/`
- `server/src/modules/timeline/`
- `server/src/services/novel/application/`
- `server/src/events/sideEffects/`
- `server/src/prompting/`
- `client/src/pages/`
- `shared/`
- `docs/`

## 来源文档

- [Docs 管理约定](../../README.md)
- [自动导演执行面隔离与 API 保活计划](../../plans/auto-director-execution-plane-isolation-plan.md)
- [导演模式模块化与状态治理改造清单](../../plans/director-mode-module-state-refactor-checklist.md)
- [Novel Director 子系统](../../../server/src/services/novel/director/README.md)
- [Novel 应用能力层边界](./novel-application-services.md)
- [章节 Runtime 边界](./chapter-runtime-boundaries.md)
- [事件副作用边界](./event-side-effect-boundaries.md)
