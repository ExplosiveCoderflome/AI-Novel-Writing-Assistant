# Agent 入口归属与收口规则

## Background

项目演进过程中曾先后出现多套对话式 Agent 入口（`/chat-legacy`、`/creative-hub` + `server/src/agents/`、V2 导演各阶段审核对话，以及全新的 V2 开书向导与改书助手）。对于零基础写作新手而言，在主导航中并存多个职责重叠的 Agent 入口会显著增加认知负担，且旧版 Creative Hub 无法直接立项或编辑 V2 自动导演作品。

## Decision

建立清晰、单一职责的 V2 Agent 拓扑，并将旧版 Agent 入口收口为非主导航的只读/兼容层：

| 场景 | 正式入口 | 后端归属模块 | 职责边界 |
| --- | --- | --- | --- |
| 从零开书（0 -> 1） | 侧栏「AI 对话开书」(`/novels/opening-chat`)、首页起步区、自动导演开书页 | `server/src/app/director/bookOpeningAgent/` | 通过 2～4 轮自然对话沉淀实时开书方案并调用 `launchNewDirectorBook` 立项 V2 作品 |
| 全书改书、台账与持久纠偏 | V2 导演工作台顶栏「AI 改书助手」抽屉 | `server/src/app/director/bookEditAgent/` | 自动感知当前工作台浏览焦点（`focusContext`），统一处理全书设定、势力、角色、关系、台账、分卷、未写大纲插删/重排、安全边界队列、持久指令与快捷工作流动作 |
| 阶段审核门局部讨论 | 导演工作台内各确认门（阵容/卷纲/章纲/正文） | `server/src/app/director/revisions/` | 仅服务于当前阶段审核稿的局部采纳与确认，不扩展为跨模块全书改书 Agent |
| 旧版 Creative Hub / 旧聊天 | `/creative-hub`、`/chat-legacy`（从主导航移出） | `server/src/agents/`、`server/src/routes/creativeHub.ts` | 冻结维护，仅保留历史线程访问与 V1 作品兼容；页面顶部显式提供进入 V2 对话开书与小说列表的直达入口 |

## Current Rule

1. **主导航单一入口**：左侧主导航「创作」分组展示「AI 对话开书」（`/novels/opening-chat`），不再在主导航暴露已冻结的 Creative Hub；`/chat` 重定向至 `/novels/opening-chat`。
2. **数据零破坏收口**：保留 `/creative-hub`、`/chat-legacy` 与 `/api/creative-hub/*` 路由，确保已有旧线程与书签可继续访问，不执行破坏性删表或清数据操作。
3. **工作台焦点自动传递**：`NovelWorkspace` 通过 `describeWorkspaceFocus` 将作者当前查看的章节、角色、分卷、章纲、世界观或台账实时投影为 `WorkspaceFocusContext`，自动注入 `BookEditAgentDrawer` 的 `focusContext`（并允许作者一键取消），避免为每个资料页重复堆叠独立的改书弹窗。

## Related Modules

- `client/src/components/layout/Sidebar.tsx`
- `client/src/router/index.tsx`
- `client/src/pages/creativeHub/CreativeHubPage.tsx`
- `client/src/pages/directorNext/workspace/workspaceFocus.ts`
- `client/src/pages/directorNext/workspace/NovelWorkspace.tsx`
- `client/src/pages/directorNext/workspace/bookEditAgent/BookEditAgentDrawer.tsx`
- `server/src/agents/README.md`
- `server/src/app/director/entry/agentTools.ts`
