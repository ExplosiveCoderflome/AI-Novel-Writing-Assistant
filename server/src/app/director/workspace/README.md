# 导演工作台保存资料投影

## 责任与来源

卷纲段内重点由 `volumeEmphasis.ts` 按书和卷读取保存的梗概，调用 `novel.volume.summary_emphasis@v1` 获取原文引用。标注请求与工作台轮询分开。来源内容及提示词版本共同确定缓存，多个浏览器可复用同一批结果。标注缺失时保留全文，生成失败可单独重试。此过程只写展示缓存，不保存新的卷纲版本。

`../workspace.ts` 是工作台读取入口，本目录通过 `index.ts` 提供世界、角色资料投影以及轻量状态/版本探针 `workspaceStatus.ts`。共享展示契约位于 `shared/types/director/workspace.ts` 与 `shared/types/director/workspaceStatus.ts`，不得把展示字段写入导演控制状态或生成任务。

`workspaceStatus.ts` 提供纯元数据列的工作台版本汇总（`readDirectorWorkspaceStatus`），查询阶段严格不选择、不扫描 `Chapter.content`、`ShortStorySegment.content` 或 `VolumePlanVersion.contentJson`，并覆盖工作台实际投影的所有数据来源（章节与原稿单元元数据、分卷版本与细纲、绑定独立大纲 `OutlineProject`/`OutlineRevision` 及改名项、角色前瞻调整 `CharacterForwardAdjustment`/`StoryPlan`、导演运行控制与 `gateJson`/`pauseJson` 摘要）。配合 `readDirectorWorkspaceDelta` 支撑 `director-next/novels/:novelId/workspace/status` 与 `/workspace/delta`：当书稿、规划、资料、审阅均无变化时直接返回 `{ changed: false, revision }`，数据库与响应均零正文扫描；依赖正文的精确 `writtenChapterCount` / `totalWordCount` 仅在完整 `/workspace` 读取时按 JS `.trim()` 口径计算。旧 `/workspace` 入口继续向后兼容，并在章节上附带 `hasContent`、`contentAvailability`（`loaded` / `unloaded` / `empty`）、`contentHash` 与 `contentVersion`，避免调用方将未加载章节误判为空章。

`chapterProse.ts` 负责按章按需加载正文与摘要投影（T06）：
- `/workspace` 与 `/workspace/delta` 支持可选参数 `proseMode=summary`、`includeChapterIds`（上限 20）与 `includeLatestWritten`（默认 true）。未传 `proseMode` 时默认 `full`，完全兼容旧客户端。
- `summary` 模式下，全书目录仅查章节元数据与 SQLite 侧去空白字数，不向 Node.js 传输其余章节正文与执行计划；仅对请求内联的当前章节（缺省回退至最新已写章节）、待审批次正文（`chapter_batch_closed`）及待审执行合同（`chapter_execution_contract`）范围按需读取正文或执行计划，使首次打开只需 1 次请求即可呈现目录与当前章，同时大幅降低千章长篇首屏体积。
- 新增 `GET /director-next/novels/:novelId/workspace/chapters/:chapterId`（单章正文与执行计划）与 `GET /director-next/novels/:novelId/workspace/chapters`（按 `ids` 或 `from..to` 批量读取，单次上限 50 章），严格遵守 `ManuscriptProject` 活跃单元隔离与跨书 404 校验。

`chapterChangeReport.ts` 与 `chapterSyncRetry.ts` 严格分离只读投影与失败补做动作（T09）：
- 历史生产内核的检查点按原始正文完整哈希核对，匹配后才按资料或时间线归入当前版本。报告与补做事务共用同一规则。同一正文的必需资料写入步骤全部完成才算同步成功。时间线仅抽取未写入时，运行中等待，运行停止后允许单独补做，准备、规划与租约记录不能作为同步证据。
- `chapterChangeReport.ts` 仅依赖轻量同步契约入口 `chapterEditor/synchronization/contracts.ts`，绝不引入同步执行服务或全书正文读取；分项投影 `artifact_sync`、`timeline_sync`、`voice_reverification` 状态与失败原因、版本过期标记（`evidenceFreshness`）、最多 3 条带来源类型（`confirmed_fact` / `planned` / `pending_check`）的下一章预计依据，以及读取 `chapterContextDeliveryReceipt.ts` 记录的下一章实际送入与省略材料。
- `chapterSyncRetry.ts` 对应 `POST /director-next/novels/:novelId/chapters/:chapterId/retry-sync`，只补做当前正文版本失败或过期的步骤，跳过已完成或整理中步骤，绝不改写正文、来源标记或导演暂停状态。

`ledgers.ts` 提供独立只读台账入口，由应用装配注入 `readLedgers`，供 `director-next/novels/:novelId/ledgers` 使用。它读取本书保存的伏笔、角色资源、资源事件和待核对提案；不依赖 V1 查询中的懒同步，也不调用生成、提交提案或确认服务。四类台账通过同一只读事务取得，所有查询都以本书 ID 限定；角色关联只使用本书角色，资源事件同时校验资源归属。

台账属于全书最新状态，不承诺逐章背包快照。展示查询不能套用生成上下文的条数预算来截断资源；损坏的证据、限制或来源字段保留可读主记录并返回警告，未知资源状态不得默认为可用。接口错误与目录正文读取独立，不能因台账失败隐藏正文。重复读取测试在隔离临时库比较持久化记录，验证无写入、跨书隔离和来源保留。

- 世界优先读取本书 `NovelWorld` 副本，副本不存在才兼容读取关联 `World`；副本缺字段或损坏不从外部样本补齐。
- 完整结构仅做现有世界归一化，不重新生成、不截取前几个条目。保存的使用范围必须通过结构校验，并核对小说与世界归属。
- 故事约定和角色动机来自保存字段；不从简介或正文推断设定。世界规则与角色变化的生成仍由既有生产模块负责。
- 角色投影包含保存的 `castRole` 与 `currentState`，供关系图展示最新全书资料；不承诺逐章历史。关系图复用 `listCharacterRelations` 和动态 Query Service 的只读查询，不调用关系重建、候选确认或角色诊断。

## 禁止副作用

读取不能调用 `ensureFromLegacyNovel`、`getNovelWorldView` 或 `WorldContextGateway.getWorldContextBlock`，它们可能初始化本书副本或构建切片。资料页轮询必须只读，不能产生 AI 用量、世界同步或小说正文修改。损坏字段以读取警告呈现，不冒充有效的空世界。

测试以独立临时库比较读取前后的保存行，覆盖本书副本与外部样本分歧、无外部绑定的本书世界、旧数据兼容和跨书范围拒绝。
