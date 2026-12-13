# 执行窗口的章节范围契约

## Background

导演台的正文启动入口（`DirectorStart`）让用户自选起始章与结束章，开书流程的全自动模式也会带上整本的章节范围开一个 run。2026 年 11 月的 issue #256 里，用户选了第 1—38 章，run 在正文准备阶段停下，报「按大纲写作每次只确认一章，请选择当前章」，0/38 章。同一句报错也在真实试玩里复现：1—3 章的范围在 open 时通过，到步骤里才被拦。

根因在 `executionWindow`（`server/src/app/director/productionInputs.ts`）：它只认 `from === to` 的单章范围，多章范围直接抛 422。而它下游的三个环节本来都按范围实现：章节细化步骤逐个处理 `targets` 数组，执行合同同步步骤按起止章选出全部章节，正文批处理步骤（新内核与旧批处理两条路）都按起止章取章。单章限制只存在于 `executionWindow` 这一处，与上下游的范围契约不一致。

## Decision

把范围支持补到 `executionWindow` 这一处，不动上下游。另一条路是在 open 时拒掉多章范围，但开书流程与导演台入口都会发出多章范围，拒掉等于把正常入口砸掉；让执行窗口返回完整范围，产品行为与入口承诺一致。

大纲交接路径（`outlineOpening/handoff.ts`）的单章限制保留：大纲开书每次只确认一章是那条路自己的产品规则，大纲启动入口发出的本来就是单章范围，两边一致，不必改。

## Current Rule

- `executionWindow` 返回授权范围内的全部章节：按卷规划匹配起止章之间的每一章，目标按章序排列，`executionRange` 取完整的起止章。
- `volume_chapter_list` 仍保持有界开场路线窗口（`min = min(3, remaining)`，`target = min(5, remaining)`），避免在开书阶段一次性生成整卷全部章节。
- 进入 `chapter_detail_bundle` 前，必须通过 `ensureExecutionWindowRoutes` 检查当前授权范围：
  - 若范围内存在**缺失章节路线**（包括授权 > 5 章、全书自动写作 `1..N`、或起始章在已规划章节之后导致的零匹配），以游标 `cursor = min(missingOrders[0], max(1, maxPlannedOrder + 1))` 按分片大小 `AUTO_FILL_ROUTE_CHUNK_CHAPTERS = 30` 循环调用 `ChapterRouteWindowService.ensureRouteWindow` 分批补齐连续路线并重读卷规划，直到覆盖全部授权范围；若某轮补齐未产生新进展或抛 `DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE`，立即停止循环并抛 422 列出剩余缺章与操作指引，既不打断默认全书自动写作，也避免单次调用无界膨胀或死循环。
  - 若存在**重复章序**（跨卷、同卷内或已保存章节表 `Chapter` 重复），禁止静默挑选其一，也不得在其上自动补齐，统一抛 422 并附共享错误码 `DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE`（定义在 `server/src/modules/director/domain/types.ts` 并通过 `server/src/modules/director/index.ts` 导出），明确列出冲突章号（含 DB 级 `duplicateOrders`）与涉及卷名；共享卷服务本身保持中性文案，由导演层统一补齐「授权范围缺少唯一的章节路线：」前缀。
  - 若自动补齐因无法继续生成而抛 `DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE` 或补齐后仍缺章，重读卷规划并抛 422（`DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE`），明确列出缺失章号范围与下一步操作指引，不依赖中文错误串匹配。
- `DirectorWorker` 在记录 `execution_failure` 事件时透传结构化错误码 `code`；`FactsLoader` 读取 `executionFailureCode` 后，`projection.ts` 在重试耗尽暂停态直接提供主导航按钮「打开节奏与拆章规划」（`/novels/:novelId/edit?stage=structured`），并保留「从保存进度继续」与「取消本次创作」，避免卡死无恢复入口。
- 范围本身无效（起止章不是正整数、起始章小于 1、结束章小于起始章）时抛 422「章节授权范围无效。」
- 未传范围时抛 400，与之前一致。
- 大纲交接路径仍要求单章范围（`OUTLINE_SINGLE_CHAPTER_REQUIRED`），与大纲启动入口的单章约定对应。

## Failure Modes

- 授权超过 5 章或已有 3 章请求 4—5 章：上游 `volume_chapter_list` 只保底 3—5 章，若下游不做 `ensureExecutionWindowRoutes` 自动补齐，会 100% 在 `chapter_detail_bundle` 触发 422 并重试耗尽死循环。
- 卷规划里缺了范围内的某一章且无法自动补齐（如缺少卷战略/中间空洞）：抛 422 并列出具体缺章号与操作指引，导演台暂停卡片提供「打开节奏与拆章规划」直达入口。
- 同一章序在两卷或同卷重复出现：抛 422 并指明冲突章号及所在卷名，导演台暂停卡片提供「打开节奏与拆章规划」直达入口，由作者清理后再继续。
- 大纲开书带多章范围：大纲交接在 open 时抛 `OUTLINE_SINGLE_CHAPTER_REQUIRED`，这是大纲路自己的规则，不是执行窗口的问题。

## Related Modules

- `server/src/app/director/productionInputs.ts`（`executionWindow`、`targetVolume`）
- `server/src/modules/director/steps/planning/chapterDetailBundle.ts`（逐目标细化）
- `server/src/modules/director/steps/planning/executionContractSync.ts`（按范围同步执行合同）
- `server/src/app/director/productionKernel/batch/step.ts`（新内核按范围取章）
- `server/src/app/director/outlineOpening/handoff.ts`（大纲路单章规则，保留）
- `client/src/components/directorNext/DirectorStart.tsx`（范围入口）
