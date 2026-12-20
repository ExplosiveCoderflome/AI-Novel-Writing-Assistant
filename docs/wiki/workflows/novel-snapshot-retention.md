# 小说版本快照保留规则

## Background

小说版本快照用于恢复大纲、拆章、正文和卷工作台状态。自动导演和批量章节生产会在关键节点写入快照，保护生成链路中的可恢复性；但如果每次自动节点都保存整本小说全量内容，本地 SQLite 会快速膨胀，并拖慢版本历史列表、备份和开发启动前的数据同步。

## Decision

自动快照是运行时安全网，不是长期版本库。系统只保留每本小说最近的自动快照窗口，用户主动创建的手动快照长期保留。列表接口只展示快照元数据，恢复接口才读取完整快照内容。

## Current Rule

- 自动快照包括 `before_pipeline` 和 `auto_milestone`，两类合并计数。
- 每本小说默认保留最近 10 份自动快照，可通过 `NOVEL_SNAPSHOT_RETENTION_COUNT` 调整。
- `manual` 快照不参与自动裁剪，恢复前自动创建的手动备份也必须保留。
- 创建自动快照后立即尝试裁剪旧自动快照；裁剪失败只记录警告，不阻断章节生产链。
- `GET /novels/:id/snapshots` 只返回元数据列与 `meta`，严禁查询或解析 `snapshotData`。每份快照的轻量元数据独立写入一条 `DirectorNextArtifact`（`type = "novel_snapshot_meta"`，`scope = snapshotId`），避免并发创建快照覆盖彼此摘要；自动裁剪在同一事务内同步删除快照与对应索引行，且延迟摘要写入前后均核对快照是否仍存在，避免复活已裁剪索引。
- **快照章节目录清单索引与按需回填（T10）**：新建快照（含 `NovelApplicationServices` 富化为 v2 载荷后）同时为每份快照写入一条轻量章节目录清单 `DirectorNextArtifact`（`type = "novel_snapshot_chapter_manifest"`，`scope = snapshotId`），仅保存 `coverage` 与每章 `chapterId`、`order`、`title`、`hasContent`、`hasWrittenProse`、`contentLength`、`wordCount` 与正文 `rawContentHash`（SHA-256）。「创作历史」（`readDirectorBookHistory`）与「本章版本列表」（`listChapterSnapshots`）只查快照元数据列并读取目录清单，不再扫描或反序列化整本 `snapshotData`；对历史遗留或清单损坏的旧快照按有界小批次懒回填一次并落盘；点击单章对比或只读提取（`getChapterSnapshot`）时再按需读取该单一快照正文。自动裁剪与离线脚本 `server/scripts/prune-snapshots.cjs` 在删除快照时同步清理对应的 `novel_snapshot_meta` 与 `novel_snapshot_chapter_manifest` 行，延迟写入同样在写前后核对快照存在性。
- 执行快照恢复时，分卷工作台写回必须透传 `syncDerivedOutline: false`，确保卷纲恢复不会反向覆盖 `novel.outline` / `structuredOutline`（大纲字段严格服从独立的 CAS 恢复结果）。
- **预览确认清单强绑定（防扩范围与重放）**：`previewRestoreFromSnapshot` 为每次预览签发一次性 `confirmationManifest`（持久化至 `DirectorNextArtifact`，`type = "novel_snapshot_restore_manifest"`），记录作品、快照、选项、大纲/分卷摘要与待恢复章节/字段基线。清单是否还能使用写在 `contentRef.lifecycle`（`pending` / `consumed`）；行上的 `status` 只用导演台账合法值，待确认是 `confirmed`，已使用是 `stale`。旧数据里的 `pending` / `consumed` 仍可识别。确认使用条件更新，同一清单只能成功一次。`POST /novels/:id/snapshots/restore` 强制要求携带该清单；确认前校验实时状态，若范围扩大、拟写字段/锁定状态/大纲/分卷或选项发生漂移，立即以 `409` 返回顶层错误码 `code`、`driftDetails` 与最新预览 `latestPreview`（前端按 `ApiHttpError` 自动刷新预览差异）且不建冗余备份；已消费清单禁止重放。执行写入时仍以清单目标为硬上限，并叠加恢复前备份与写入瞬间 CAS 校验。
- **恢复后派生资料同步与回退隔离**：正文回退后的角色声线复核与资料整理登记不得静默吞错；失败项通过 `postRestoreFollowUps` 返回并持久化至 `DirectorNextArtifact`（`type = "novel_snapshot_restore_followup_pending"`，`status = "confirmed"`，`contentRef.lifecycle = "pending"`），可通过 `GET /novels/:id/snapshots/pending-followups` 在刷新或重启后重新加载，并通过 `POST /novels/:id/snapshots/retry-followups` 幂等补做。新版本资料整理未完成前，章末变化报告与下一章上下文装配均不沿用旧版回顾或摘要（过期摘要过滤仅采信 `manual_chapter_sync:v1`、`artifact_sync_boundary:v1`、`artifact_delta_apply:v1:summary_facts`、`artifact_delta_recoverable:v1` 等摘要同步检查点）。
- **备份期间的并发保存**：确认清单只消费一次。备份完成后、写入任何字段前，用执行时读取的书稿再次核对清单内的章节内容、标题、顺序、人工编辑状态、两种大纲和生效分卷版本及内容。另一窗口可能在首次校验后、备份读取前保存，导致备份与当前值一致但均偏离作者确认的版本。此时保留新稿与备份，返回 `SNAPSHOT_RESTORE_PREVIEW_STALE`。清单外的章节仍按原有逐项冲突规则处理，实际写入仍做条件更新。
- **冲突与预览刷新**：备份前后发现冲突都要保留原始 409、`code` 和 `driftDetails`。只有刷新成功才附带 `latestPreview`。刷新失败记录服务端诊断，客户端重新请求预览。重新请求期间和失败后，缓存可能仍保留上次的确认清单，必须等新预览加载成功并带有确认清单才能再次确认。
- **统一快照覆盖范围推导**：快照列表、创作历史与恢复预览统一调用 `deriveNovelSnapshotCoverage` 从实际载荷推导章节条目数、非空正文数与缺失项；空串/纯空白章不计入已写正文，仅存校验摘要的世界切片必须明确标注「仅含校验摘要，不含完整世界设定」。
- 一次性存量治理使用 `server/scripts/prune-snapshots.cjs`，默认 dry-run；执行删除前必须创建已校验的 SQLite 备份，并在删除后执行 `VACUUM` 回收磁盘空间。

## Failure Modes

- 如果版本历史列表重新变慢，优先检查列表接口或前端是否重新读取了 `snapshotData`。
- 如果 `NovelSnapshot` 继续成为数据库最大表，优先检查自动快照裁剪是否被跳过、环境变量是否配置过大、或是否有新 triggerType 没被纳入自动快照集合。
- 如果清理脚本执行失败，先确认开发服务已停止、备份目录可写、目标数据库是 SQLite `file:` URL，并查看 `PRAGMA quick_check` 是否通过。

## Related Modules

- `server/src/services/novel/novelCoreSnapshotService.ts`
- `server/src/services/novel/snapshot/novelSnapshotMetaIndex.ts`
- `server/src/services/novel/snapshot/novelSnapshotChapterManifest.ts`
- `server/src/services/novel/snapshot/snapshotCoverage.ts`
- `server/src/app/director/workspace/bookHistory.ts`
- `server/src/services/novel/snapshot/snapshotRestoreManifest.ts`
- `server/src/services/novel/snapshot/snapshotPostRestoreFollowUp.ts`
- `server/src/services/novel/snapshot/novelSnapshotRestoreService.ts`
- `server/src/services/novel/application/NovelApplicationServices.ts`
- `server/scripts/prune-snapshots.cjs`
- `client/src/pages/novels/components/VersionHistoryTab.tsx`
