# 单章质量决策模块（纯函数）

本目录沉淀长篇单章生成中的确定性质量与选稿决策，不依赖数据库、网络、时钟或模型 SDK，可独立通过离线夹具回放验证。

## 归属

- `evaluateChapterAcceptance`：把结构化验收包、风格泄漏检查与评分阈值投影为统一的评估摘要。
- `decideAfterOriginalAcceptance`：在首次评估后决定是保留原稿提交，还是进入一次自动修文（含 `fast_draft`、非补丁审校风险延后、仿写专名仅局部修补等规则）。
- `evaluatePostRepairDraft`：在修文返回后识别可恢复失败、无变化跳过复验与严重表达退化拦截。
- `resolveCandidateRewriteGuard` & `decideAfterCandidateVerification`：校验复验事实与重写护栏，在原稿与候选稿间做确定性二选一。
- `buildQualityDebtAttribution`：为未通过章节构建结构化质量债归因。

## 约束

- 只消费已结构化的 AI 评估结论与确定性校验事实，不引入关键词或正则语义路由。
- 外部模块统一通过 `decision/index.ts` 导入。
