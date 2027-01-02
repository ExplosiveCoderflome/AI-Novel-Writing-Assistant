# 章节运行时 Schema 边界

`chapterRuntime.ts` 是对外兼容门面和跨域运行包装配合同。本目录按稳定领域拆分可独立维护的 Schema：

- `styleSchemas.ts`：写作风格合同与运行时样式上下文。
- `dynamicCharacterSchemas.ts`：动态角色、关系阶段、阵营轨迹与出场风险。
- `payoffSchemas.ts`：Payoff 账本运行时投影。
- `qualitySchemas.ts`：审计、接收、样式审查和长度控制结果。

外部模块应继续从 `@ai-novel/shared/types/chapterRuntime` 导入，不应依赖本目录内部文件。子模块只能持有纯 Zod Schema 和推导类型，不得引入数据库、服务单例或运行编排。

章节上下文中的 `postGenerationStyleReviewEnabled` 是书级检测开关快照，旧上下文缺少该字段时沿用开启默认。有效写法合同的 `meta.antiAiRulePolicies` 携带规则身份、自动修文权限和可选的检测线索（旧快照可缺省）；它属于可验证的执行配置，不能用正文关键词判断替代。正文接收、检测报告和缓存身份应消费同一快照。检测报告复用统一验收的证据，局部修文与章节终态仍由生产运行时拥有。

`styleSignalPolicy` 是作业拥有的候选统计策略，缺失时不扫描；不能在恢复时用默认值补齐。`styleReview.signalScan` 即使 AI 检测不可用也可保留，不能被解释为有效违规或通过结论。层次、只报告项和 rewriteGuard 在共享 Schema 往返；历史缺层次数据允许查看，但不能授权自动修文。

风格报告可携带 `perspectiveCheck`：`expected` 来自书级上下文，`observed` 与连续原句由 AI 核对。人称和限知范围不是同一字段；缺失的历史核对项只表示没有记录，不能显示为符合本书设置。程序核对来源与结构一致性，不以正文关键词替代 AI 识别实际人称。
