# v1.0 第六阶段（D6 + R1–R4）离线评测与交付就绪自查报告

- **整合分支**：`v1-dev`（统一整合 PR `#660` → `beta`，包含 Stage 1–6 全量后端与前端工作台闭环）
- **评估性质**：离线确定性代码契约、15 样本全量离线评测、180 章 54 万字多格式导出实测、前后端全量构建与 HTTP 闭环、旧版升级兼容与中断恢复隔离演练；**真实外部模型 API 实测与多人匿名盲读尚未执行**（需单独授权真实 API 预算后运行）。

## 1. D6 · 15 样本全量原创评测集与五组生产方式（A–E）真实分流（Batch 5）

- **全量 15 个原创样本（E01–E15）** 已落地于 `server/tests/evaluations/fixtures/`：
  - `E01` 梅雨信箱（现实克制收尾）、`E02` 丢失的钥匙、`E03` 双重身份、`E04` 一封旧信、`E05` 三次章末、`E06` 改过的开头
  - `E07` 老街书名（都市生活悬疑）、`E08` 已归还（现实群像）、`E09` 两个名字（历史悬疑化名边界）、`E10` 一碗冷饭（家庭现实动作表达）、`E11` 边城补给（末日生存物资地理连续性）、`E12` 两封密令（古代权谋信息差）、`E13` 青云问阶（传统玄幻升级与越级代价）、`E14` 檐下听雨（慢热言情克制留白）、`E15` 零号回廊（科幻无限流跨副本规则代价）
- **五组生产方式对照与匿名盲读包生成器**：`server/scripts/writing-eval/compare-modes.cjs` + `lib/modeStrategies.cjs`
  - 覆盖 **A（精简基线直接调用，不接正式写入口）/ B（完整 V2 装配+写作）/ C（F5 lightweight 并列出省略步骤）/ D（F4 原文优先查证并记录来源/截断/增量）/ E（复用 B 初稿 + D1-mini 独立冷读 + 局部修文；超 1–10 章范围回退 cumulative 单章冷读）**。
  - 各组必须实际执行规定阶段并暴露流程差异；**不要求五组正文文本必须不同**。
  - 报告保留 `executionMode: offline_mock_harness`、`liveModelVerified: false` 与成本 `unknown`，不伪造实测费用。
  - 按确定性种子随机洗牌匿名标签（`版本甲～版本戊`）并生成独立密封对照表（模板见 `docs/evaluations/v1-blind-review-packet-template.md`）。
- **逐次契约与专属断言**：`run.cjs` / `lib/contractChecks.cjs` 按 `task/stage/attempt/model` 断言硬约束与禁入标记（扩写阶段故意丢硬约束必须失败）；`lib/caseAssertions.cjs` 为 E01–E15 绑定业务入口与正反例（如 E02 丢失/已找回、E05 连续反转/刻意重复例外、E03/E12 秘密隔离零容忍）。

## 2. R3 · 180 章 / 50 万字以上长篇多格式导出校验

- 隔离 SQLite 验收测试：`server/tests/longFormExportR3Sqlite.test.js`（Batch 6A 已加固）
- 构造 **180 章、超 54 万字** 长篇样书，通过正式导出服务 `novelExportService.buildExportContent` 实测全部四种格式：
  - `TXT`：逐章正文全量一致（第 1…180），零 API Key / 凭据泄露。
  - `Markdown`：解包章节区完整 JSON，逐章标题与正文全量比对。
  - `JSON`：精确导出 180 章，章节序号严格单调 `1..180`，逐章正文全量一致；流水线 `error` / `payload` 凭据脱敏为 `[REDACTED]`。
  - `ZIP`：实际 `yauzl` 解包校验全部 180 个分章文件名与正文，而非仅检查中央目录头计数。

## 3. 前后端完整业务闭环（服务端薄路由 + 导演工作台 + 模型路由预检）

- **薄 HTTP 路由**：
  - `server/src/modules/novel/production/http/novelV1StudioRoutes.ts`（挂载于 `novelRouteRegistration.ts`），暴露 D2、D1、D3、D7（含 #647 整章安全重写预检）与 D5（隔离剧情推演 explore/preview-merge/merge）共 13 个校验完整的 REST 端点。
  - `server/src/routes/llm.ts` 新增 `POST /api/llm/model-routes/preflight`（F5 能力兼容性预检与真正生效配置摘要，对应 #605 / #607 / #620）。
- **前端界面闭环**：
  - 导演工作台按需懒加载挂载「试读与精修」视图（`client/src/pages/directorNext/workspace/studio/`），内含 **独立试读与读感曲线（D1）**、**二稿精修与整章安全重写（D7 / #647）**、**本书创作偏好管理（D3）** 与 **隔离剧情推演（D5）** 四大标签页，顶部展示已确认全书创作共识（D2）。
  - 模型路由设置页（`client/src/pages/settings/ModelRoutesPage.tsx` + `ModelRoutePreflightBadge.tsx`）新增单任务「能力预检」按钮与生效配置摘要。
  - 全部中英文 1:1 词条通过 `prepare:i18n`、`check:i18n`、`i18n-locale-contract`、`i18n-ui-coverage` 与 `uiVisualContract` 校验。

## 4. R4 · 存量旧书零迁移兼容、中断恢复与资产可迁移性验证

- 隔离 SQLite 回归测试：`server/tests/v1UpgradeRecoveryR4Sqlite.test.js`
  - **旧书兼容**：模拟 v0.9.9 / v0.9.10 无新字段存量长篇，验证 F2/F4/D2/D3 只读链路零崩溃、零强制写库、完整度诚实回报。
  - **中断恢复与锁保护**：验证批处理部分失败时 `human_locked` 绝对不被覆盖，单条与整批撤回字节级还原原稿，以及中断后正文变更触发 D7 / D5 过期基线哈希拒绝。
  - **模型无关偏好导出**：验证导出时自动剥离私稿原句、默认严禁跨书泄露、仅显式开启跨书复用且获授权的长期偏好才生效。
  - **V1/V2 版本与代次隔离**：验证 F5 `validateAndNormalizeChapterExecutionPlan` 拦截跨版本、过期代次与越权覆盖预算/锁定申请。
- Batch 6A 真实历史结构夹具：`server/tests/legacyDbUpgradeRecoveryR4Sqlite.test.js` + `server/tests/testInfrastructure/legacySqliteFixture.cjs`
  - 按 v0.9.9 / v0.9.10 迁移 tip（batch6 之前）应用真实 `migrations.sqlite` SQL 构建旧库，再经 `ensureRuntimeDatabaseReady` 升级。
  - 覆盖换模型配置、离线重复重启幂等、SQLite 文件复制还原演练，以及章节正文 / `human_locked` 来源标记 / 人物关系 / 授权偏好 / 三个月前修改理由与外键完整性。桌面备份 ZIP 快照与还原校验仍待作者本机数据目录副本确认。
  - PostgreSQL 隔离：`server/tests/postgresMigrateDeployPath.test.js` 断言 batch6 双 schema 与 PG 方言安全（live PG 仍需 `pnpm test:pg-live` + `PG_ADMIN_URL`）。

## 5. R1–R4 正式发布前仍需完成的硬性验收项（不遗漏、不虚报）

| 类别 | 当前状态 | 正式发布前必须完成 |
|---|---|---|
| **R1（F0–F5 + D1/D2/D3/D5/D6/D7 核心）** | 前后端闭环、PromptAsset、HTTP API 与离线自动化回归均已通过 | 整合 PR `#660` 审查并合入 `beta` 后执行联合回归与手工交互走查 |
| **R2（P1 特性开关与退出记录）** | D4/D5/D8 均具备独立边界与零侵入草案保护 | 结合真实模型评测结果决定默认开关状态；60 万字外部手稿完整五轮二稿留待 P1/v1.0.x |
| **R3（交付与导出验收）** | 180 章 / 54 万字四格式**逐章全量正文**与 ZIP 解包、凭据脱敏自动化已通过 | 由作者/测试完成浏览器实机渲染与交互验收（新手首章、老用户续写、中英文改稿走查）；真实 100 章连续生成仍待授权 |
| **R4（长期资产与桌面发布）** | 历史迁移夹具升级 / 换模型 / 离线重启 / SQLite 文件复制还原演练与 PG 双 schema 隔离自动化已通过 | 在作者本机真实桌面数据目录副本上再确认桌面备份还原；执行 `pnpm verify:delivery` 与桌面发布检查后方可晋级 `main`；live PG 需 `PG_ADMIN_URL` |
| **D6 / Gate ⑥（真实模型质量与盲读）** | 15 样本与 A–E 匿名盲读脚手架已就绪 | **需明确授权真实模型 API 预算**后，执行 20 章对比、100 章连续实测与多人匿名盲读 |

## 6. 主链深度接线缺口审计与多 Agent 接力清单（2026-12-25 更新）

经全仓静态调用图核查，当前 `v1-dev`（PR `#660` / `#662`）已打通 **独立读者冷读（D1）**、**全书理解读取（D2）**、**二稿精修与整章安全重写（D7 / #647）**、**隔离剧情推演（D5）**、**模型路由能力预检（F5 / #605 #607 #620）** 及 **新手首屏进度条（R3）** 的前后端闭环；本分支（`feat/v1-dev-p0-mainchain-wiring`）已完成全部 3 项 P0 主链深度接线（离线自动化回归已覆盖，真实外部模型 API 与真人盲读仍未执行）：

| 接力编号 | 优先级 | 状态与核心落点 | 验收证据 / 剩余项 |
|---|---|---|---|
| **P0-1 正文生产主链注入** | P0 | **已完成（3/3）**：① D3 本书已确认偏好（PR `#662`）与 ② F4 远期关键线索原文回读（`lookupScopedProseEvidence`，`perspective: "reader"` + `boundary: "before"`）③ D2 当前章人物认知边界（从真实生产表 `StoryStateSnapshot(InformationState/CharacterState)`、按章历史 `CharacterMindSnapshot` 与 `CharacterForwardAdjustment` 装配，经 `resolveEpistemicPerspectiveView` 严格截止本章前、按当前章号解析剧情内改名生效称呼、跨数据源按规范化原始文本与格式化摘要去重同一信念，并防未来事实 `subject` 泄露）已通过 `server/src/services/novel/runtime/context/chapterV1ContextEnrichment.ts` 接入 `GenerationContextAssembler`、`chapterWriterPrompt`（独立保底预算 `author_preferences: 400` / `character_epistemic_boundaries: 600` / `distant_prose_evidence: 900`，`review` 验收阶段保持隔离）及调用级回执 `contextGroupLabels.ts` | 离线 SQLite 回归 `server/tests/p0MainchainWiringSqlite.test.js` 验证写第 30/80 章时有效 Prompt 与回执均包含三项资料、不依赖任何孤儿 `CreativeDecision` 夹具、不泄露未来章/未来 `subject`/他者秘密、第 1/10/19/20 章准确切换剧情内改名生效称呼且第 20 章不泄露当章新事实（已回退改名不污染）、跨 `InformationState`/`CharacterState`/`CharacterMindSnapshot` 信念不重复占用配额，且未绑定大纲自由写作零额外注入 |
| **P0-2 手动改稿自动提炼偏好** | P0 | **已完成**：新增纯前端队列 `client/src/lib/authorPreferences/editObservationQueue.ts` 与共享组件 `client/src/components/chapterEditing/useManualEditPreferenceProposal.ts` / `AuthorPreferenceCandidateBanner.tsx`，已接入 `ChapterEditorShell.tsx` 与 `ChapterReader.tsx`（含版本恢复保存 `isSnapshotRestore` 标记、纯插入/纯删除相邻锚点提取与 `once` 作用域指向下一章 `chapterOrder + 1`）；后端 `AuthorPersonalizationService` 同步拒绝前后文本相同的空改信号，`/v1/preferences/confirm` 支持透传支撑例句 | 单次修改、被动保留、快照/版本恢复、自动修复与重复指纹均不弹窗；纯插入/纯删除与替换改稿累计 `>= 2` 条实质主动改稿后调用 `/v1/preferences/propose` 展示轻量「确认启用 / 忽略」卡，`once` 规则仅作用于下一章，支持一键撤销且下章零残留（详见 `p0MainchainWiringSqlite.test.js` 与 `client/tests/p0MainchainEditorWiring.test.js`） |
| **P0-3 修改旧章自动三层影响提示** | P0 | **已完成**：新增只读服务 `server/src/services/novel/context/chapterManualEditImpact.ts` 与薄路由 `POST /api/novels/:id/v1/chapters/:chapterId/change-impact`，前端新增 `client/src/lib/chapterChangeImpact/changeImpactHandoff.ts` 与 `useHistoricalChapterImpact.ts` / `HistoricalChapterImpactBanner.tsx`，已接入 `ChapterEditorShell.tsx`、`ChapterReader.tsx`（后续无影响或末章保存自动清空旧报告）并打通改书助手预填与「试读与精修 -> 剧情分支推演」交接（消费后自动清理交接请求且章节刷新不重置用户输入问题） | 末章不触发；历史旧章保存后返回第一层失效摘要范围、第二层带原句与偏移的事实冲突及第三层 `needs_review` + `authorDecisionRequired: true` 人物动机复核项；绝不静默改写任何后文正文（浏览器实机交互验收留待作者走查） |
| **P1-4 导演 V2 接入 D4 / D8 实验开关** | P1 | **已完成（默认关闭，离线回归通过）**：在 `shared/types/director/experimentalOptions.ts`、`RunLaunchInput` 与 `POST /api/director-next/commands` 新增严格可选的 `experimental` 开关，并在 `server/src/app/director/productionKernel/experimental/` 挂载 `resolveAdaptiveWindowForBatch`（D4）与 `runCharacterAgencyDraftForBatch`（D8）。开关关闭时零额外调用、零事件、零 Profile 改动；D4 开启后经 F5 模型路由能力预检与 `validateAndNormalizeChapterExecutionPlan` 守卫（版本/代次/锁定/手改/预算上限），保留任务动态 `outputBudgets`（不恢复固定 3200），并将批准的 `distantProseQueries` 仅经 F4 只读回读接入上下文，预检不兼容或异常自动回退标准方案；D8 开启后仅在窗口/关键节点执行只读隔离草案推演（上限 5 人/2 轮、严格单角色秘密隔离、零写正文与世界状态）；前后端均已提供默认折叠的实验开关与 `DirectorPanel` 只读回执面板（中英文 1:1 i18n） | `pnpm lint` 全绿；`pnpm verify:delivery` 全绿（服务端 `test:quality` 1701 通过 / 0 失败 / 6 跳过、前端 `test:quality` 259/259 通过、`test:e2e` 2/2 通过）；离线专项回归 `server/tests/directorNext/p14ExperimentalSwitchesSqlite.test.js`、`server/tests/directorNext/boundary.test.js`、`client/tests/batch1DirectorSetupUi.test.js`、`client/tests/i18n-director-start-navigation.test.js` 覆盖默认关闭零开销、HTTP 严格校验、模块边界约束、D4 守卫与回退、D8 秘密隔离与零写库及中英文展示（真实外部模型 API 与真人盲读仍未执行） |

> **给其他审查与开发 Agent 的协作约定**：
> 1. 所有 v1.0 开发与修复统一基于分支 `v1-dev`（PR `#660` / `#662`），提交前先 `git fetch origin` 并与 `origin/v1-dev` 对齐，避免覆盖并行 Agent 的修复。
> 2. 禁止在未运行真实外部模型 API 与真人匿名盲读（Gate ⑥ / D6）前宣称创作质量已提升。
> 3. 涉及前端文案须保持中英文 1:1 词条并运行 `pnpm --dir client run prepare:i18n`、`typecheck`、`uiVisualContract` 与 `i18n-ui-coverage` 校验。
