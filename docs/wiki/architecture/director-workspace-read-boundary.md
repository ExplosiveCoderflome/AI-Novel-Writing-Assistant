# V2 创作工作台只读聚合、增量刷新与按章正文边界

## 背景

V2 创作工作台需要承载从几十章短长篇到两千章以上超长篇的持续阅读、编辑与导演协作。早期 `/director-next/novels/:novelId/workspace` 每次打开与轮询都会读取并序列化整本书全部 `Chapter.content` 与执行计划，在千章规模下带来近 10 MB 单次响应、全表大文本扫描和切章卡顿。

## 决策与运行契约

1. **三层只读接口分工**：
   - `GET /workspace/status` 与 `GET /workspace/delta`：先以纯元数据探针计算 `workspaceRevision`（严格不扫描 `Chapter.content`、`ShortStorySegment.content`、`VolumePlanVersion.contentJson`）。若 `knownRevision` 一致，直接返回 `{ changed: false, revision }`。
   - `GET /workspace` 与 `/workspace/delta`（可选 `proseMode=summary`、`includeChapterIds` 上限 20、`includeLatestWritten`）：未传 `proseMode` 时默认 `full` 以兼容旧客户端；`summary` 模式下全书目录仅查元数据与数据库侧去空白字符长度，仅内联当前章（缺省回退最新已写章）、待审批次正文（`chapter_batch_closed`）与待审执行合同（`chapter_execution_contract`）。
   - `GET /workspace/chapters/:chapterId` 与 `GET /workspace/chapters`（按 `ids` 或 `from..to`，上限 50）：按需读取单章或小范围正文及执行计划，严格遵守 `ManuscriptProject` 活跃单元隔离与跨书 404 校验。
2. **双库一致的空白正文判定**：
   - 统一通过 `server/src/db/sqlWhitespace.ts` 依据当前数据库方言生成 SQL（PostgreSQL 使用 `CHAR_LENGTH(BTRIM(COALESCE(col, ''), $1))`，SQLite 使用 `LENGTH(TRIM(COALESCE(col, ''), ?))`），参数覆盖全部 25 个 ECMAScript 空白与行结束字符，确保全量工作台、摘要工作台与首页进度统计口径完全一致。
3. **版本先后一致性（防止旧数据配新版本）**：
   - `readDirectorWorkspace` 必须在查询小说与章节表**之前**取得 `revision`（或复用调用方预读的 `precomputedRevision`），保证并发写入发生时返回的 `workspaceRevision` 绝不新于快照内容，下一次 `/workspace/delta` 必然能检测到变化并补齐最新数据。
4. **前端过期响应与缓存保护**：
   - `chapterProseLoader.ts` 与 `useWorkspaceChapterProse.ts` 通过单调请求序号、`AbortController`、书/稿本/章节 ID 及 `updatedAt`/字数/哈希版本比较，阻止快切或后台更新后的旧正文响应覆盖新章节或新版本缓存。
   - 增量刷新合并时，元数据未变化的已加载章节同时保留其缓存正文与 `executionPlans`；行内编辑未保存期间永不静默覆盖当前编辑草稿。
5. **章末变化、失败局部补做与下一章上下文回执（T09）**：
   - `chapterChangeReport.ts` 只读投影仅引用轻量契约 `server/src/services/novel/chapterEditor/synchronization/contracts.ts`，严禁引入同步执行服务；当正文更新或资料同步失败时显式标记 `evidenceFreshness.status = "stale"` 并隐藏旧回顾与失效原句。
   - 局部补做由独立写入口 `chapterSyncRetry.ts`（`POST /director-next/novels/:novelId/chapters/:chapterId/retry-sync`）承接，仅重排失败/过期步骤，已完成与整理中步骤幂等跳过，绝不改动已保存正文或导演运行状态。
   - `chapterContextDeliveryReceipt.ts` 在 `novel.chapter.writer` 执行完成时非阻塞记录实际选入与预算裁剪省略的上下文块，供上一章章末面板展示下一章实际送入材料核对。回执行状态使用 `confirmed`，并且不进入导演产物台账扫描。

**批次审阅与完稿检查的本地恢复**

完稿确认回执只证明对应正文已经确认。作者继续审阅后产生的本机草稿仍按章节原文基线核对，重新打开时有草稿则恢复核对，只有本次确认成功或作者明确放弃才清理对应修改。

- 两处审阅共享同一套本机保存逻辑，按作品和审阅范围隔离。修改只保存与原稿不同的段落及其原值，兼容已有整章草稿。阅读位置、未发输入与最多 40 步撤回历史都属于本地会话，不作为正文提交或进入后续上下文。
- 重开时按章节原稿指纹验证。失效的撤回历史不能重放。冲突章节逐段对照后由作者选择使用哪些修改，未处理前禁止确认整批或交付。重新套用只更新草稿，也可撤回。
- 隐藏、离开或卸载时补存尚未写入的内容。保存和清理前比对上次读取或写入的本机记录，发现其他窗口改动时保留对方的记录，并提供当前修改的手动备份。此检查只降低同机覆盖风险，最终提交仍由服务端核对版本。

6. **阶段复盘（批次体检）只读契约与原子防覆盖**：
   - 复盘逐章结果必须覆盖本次实际纳入的已写章节。缺章的旧记录同样按部分完成处理，保留已核验结果并允许补查。正文或计划变化后按新版本重新检查，不能拼接旧证据。
   - 阶段复盘以 `DirectorNextArtifact` 存储配置（`director_batch_stage_summary_settings`，`autoRunOnBatchComplete` **默认关闭**）与结构化结果（`director_batch_stage_summary`），不直接修改正文、细纲、账本或 AI 改书助手对话历史。
   - `GET /director-next/novels/:novelId/batch-stage-summary` 严格只读：仅用元数据 SQL 探针计算可用章节范围，按需读取目标区间及上一章衔接片段的正文与规划（绝不扫描全书正文），并结合区间内正文/规划哈希与上一章结尾哈希实时推导 `freshness`（`fresh` / `stale` 与具体变动章节号）。
   - `POST /generate` 与批次关闭时的非阻塞自动触发共享进程内 `(novelId, scope, fingerprint)` 并发去重，严格过滤模型输出中越界/重复/虚构的章节、过渡及建议，并在持久化事务内原子复核实时指纹与 `runId` 所属小说归属（`persistBatchStageSummaryGuarded`），防止生成耗时期间正文或上一章结尾更新后旧复盘覆盖新版本；超过 20 章的自动批次按末尾 20 章窗口执行且绝不阻塞章节生产。

## 相关模块

- `shared/types/director/workspaceStatus.ts`
- `shared/types/director/chapterChangeReport.ts`
- `server/src/db/sqlWhitespace.ts`
- `server/src/app/director/workspace.ts`
- `server/src/app/director/workspace/workspaceStatus.ts`
- `server/src/app/director/workspace/chapterProse.ts`
- `server/src/app/director/workspace/chapterChangeReport.ts`
- `server/src/app/director/workspace/chapterSyncRetry.ts`
- `server/src/services/novel/chapterEditor/synchronization/contracts.ts`
- `server/src/services/novel/runtime/chapterContextDeliveryReceipt.ts`
- `server/src/services/novel/catalog/queries/NovelBookProgressQuery.ts`
- `client/src/pages/directorNext/workspace/chapterProseLoader.ts`
- `client/src/pages/directorNext/workspace/useWorkspaceChapterProse.ts`
- `client/src/pages/directorNext/workspace/changes/ChapterChangeReportPanel.tsx`
- `shared/types/director/batchStageSummary.ts`
- `server/src/prompting/prompts/novel/director/batchStageSummary.prompt.ts`
- `server/src/app/director/workspace/batchStageSummary/`
- `client/src/pages/directorNext/workspace/batchSummary/`

审阅草稿跨版本重新套用时，段号仅用作展示。按存下的原文查找唯一目标段，重复原句由作者选择，原文改动或缺失时需显式指定新目标。多个修改不能指向同一段。章节已移除时保留草稿文本供复制，禁止将选中状态切到缺失章节。
