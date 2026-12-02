# i18n 阶段开发进度（2026-12-02）

## 当前状态

本分支保存尚未完成的 i18n 开发成果，供后续继续开发和审阅。功能开发按用户要求暂停，本次提交与推送不代表完整接入、合并主线或发布。

开发分支为 codex/i18n-foundation，本报告随阶段提交保存。

范围为简体中文与英文界面。小说正文、AI 创作内容、用户资料、提示词执行内容和保存的业务身份沿用原规则。构建保留 TypeScript 7.1.0-beta；TypeScript 5.9.3 兼容别名只用于迁移工具的源码解析。

## 已完成的主要范围

- 中英文资源、语言选择与设备偏好、数字与日期显示，以及网页、手机和桌面启动入口的语言衔接。
- 首页、导航、小说基础信息和开书向导，以及角色、世界、写法、大纲、创作中枢等主要工作区的大范围界面迁移。
- 导演状态、恢复入口、预算与质量提示、运行记录和任务显示元数据；原执行与确认身份、恢复约束和质量债务规则保留。
- 导演阅读器中的故事、世界、卷章资料、人物出场、阶段审阅、伏笔和背包阅读，以及正文和章节编辑的主要界面。
- 故事星图、候选方向讨论与下一轮调整，保留原灵感、意见草稿、字段勾选和实际发送的创作请求。
- 提示词工作台的编辑、预览、目录元数据、版本与引用显示，以及五阶段创作流程、主线导览、31 个主题和 193 个提示词入口的显示。
- 模型路由用途、连接诊断、结构化恢复、保存回执及开书准备说明的双语显示。

以上列出已接入范围，不表示这些功能的所有历史诊断或整个应用的全部界面已完成本地化。

## 当前仍需处理

当前源码扫描仍定位到 **73 处直接界面文案，分布于 24 个文件**。这个计数只覆盖扫描器能识别的 JSX 文案，不能用作整体完成百分比。

| 文件 | 当前候选数 |
| --- | ---: |
| `client/src/pages/shortStory/ShortStoryStudioPage.tsx` | 9 |
| `client/src/pages/novels/components/chapterEditor/ChapterEditorShell.tsx` | 7 |
| `client/src/pages/novels/components/chapterEditor/ChapterEditorSidebar.tsx` | 6 |
| `client/src/pages/novelUsage/components/InvocationDetail.tsx` | 6 |
| `client/src/pages/novels/components/characterWorkspace/CharacterRelationshipGraphPanel.tsx` | 5 |
| `client/src/pages/novels/NovelCreate.tsx` | 5 |
| `client/src/mobile/terminal/MobileRecords.tsx` | 4 |
| `client/src/pages/promptWorkbench/PromptWorkbenchPage.tsx` | 4 |
| `client/src/pages/knowledge/components/ConnectionTestControl.tsx` | 3 |
| `client/src/pages/knowledge/components/KnowledgeEmbeddingSettingsCard.tsx` | 3 |
| `client/src/pages/novels/components/characterPanel/SupplementalCharacterDialog.tsx` | 3 |
| `client/src/components/layout/navigation/GlobalNavigationMenu.tsx` | 2 |
| `client/src/pages/novels/autoDirector/StageCandidates.tsx` | 2 |
| `client/src/pages/novels/components/chapterEditor/ChapterEditorDirectorPanel.tsx` | 2 |
| `client/src/pages/novels/simpleCreation/SimpleCreationMaterialsPanel.tsx` | 2 |
| `client/src/pages/tasks/components/TaskCenterListPanel.tsx` | 2 |
| `client/src/components/layout/resizableWorkspace/WorkspaceColumns.tsx` | 1 |
| `client/src/pages/drama/DramaProjectPage.tsx` | 1 |
| `client/src/pages/novels/components/chapterEditor/ChapterTextEditor.tsx` | 1 |
| `client/src/pages/novels/NarrativeFormNovelEditRoute.tsx` | 1 |
| `client/src/pages/novels/NovelChapterEdit.tsx` | 1 |
| `client/src/pages/promptWorkbench/components/PromptEditorShell.tsx` | 1 |
| `client/src/pages/settings/components/SettingsReadinessCard.tsx` | 1 |
| `client/src/pages/worlds/components/workspace/WorldHandbookEditor.tsx` | 1 |

其他未闭环事项：

- 非 JSX 的固定标签、系统错误与业务提示生产者需要继续盘点和核验，尚无可靠的剩余总数。
- 共享 schema 中的自定义校验与业务诊断需要检查是否具备明确的界面消息描述符。未知模型或外部诊断应保留原文。
- 卷纲、流水线等草稿交互与全局回归仍需完成最终核对。
- 需要完成整体 Web/Desktop 验证和实际 UI 验收。当前没有完成视觉验收或桌面安装包发布。
- 服务端完整 TypeScript 7 检查仍未通过：当前环境缺少 Prisma 生成模型/枚举类型，另有下游 any/unknown 等诊断；尚不能将所有错误归因于单一原因。

源码中其余含中文字符串也包含刻意保留的创作内容、原始诊断和兼容回退，不能直接将它们视为遗漏或批量翻译。

## 验证证据及限制

- 最近一次前端 pnpm --filter @ai-novel/client build 已通过，包含 TypeScript 7 类型检查；随后仅整理文档、提交记录及已确认不改变语法树的空白，没有扩展功能。
- Prompt 创作流程这一批的 44 项定向检查通过，覆盖语言资源、工作台元数据与草稿、图谱节点和相机合同、导览、搜索、版本、焦点、原文与复制结果。
- 模型路由及开书准备这一批的 26 项检查通过，另复用相同代码下已通过的 2 项开书恢复检查。覆盖草稿、协议与格式、批量任务范围、空输出上限、重试上限、保存请求和生成条件。不同批次包含重复的基础检查，数量不能相加作为独立测试总数。
- 同步主线阶段的 shared 构建、桌面类型检查/构建与语言测试已有通过证据，作为历史阶段验证保留。本次提交准备未重复桌面打包，不据此宣称整体跨端验收通过。
- 这些是定向验证，不能替代全部客户端/服务端测试、端到端验收或发布验证。测试使用本地适配器及必要的图形/控件叶节点替身，没有发起真实模型调用。

可复核的最近定向命令：

~~~powershell
pnpm --filter @ai-novel/client build
cd client
node --experimental-strip-types --test tests/i18n-prompt-creation-flow.test.js
node --experimental-strip-types --test tests/i18n-model-route-readiness.test.js tests/i18n.test.js tests/i18n-messages.test.js
node --experimental-strip-types --test tests/autoDirectorCreateRecovery.test.js
~~~

## 后续接续顺序

1. 处理表中的直接界面候选，并继续核对同模块的非 JSX 显示。
2. 完成系统消息和共享校验的描述符核验，保留 AI 内容与未知外部诊断边界。
3. 处理服务端完整类型检查缺口，执行最终跨端回归和 UI 验收。
4. 达成完整接入并通过验证后，再按功能分支、beta 和 main 的既有流程集成。
