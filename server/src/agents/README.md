# 遗留 Agent 运行时边界（Frozen / Legacy）

本目录（`server/src/agents/`）承载早期 Creative Hub（`/creative-hub`）与旧版 V1 自动导演的工具调度与多智能体运行时。

## 当前状态与维护规则

- **冻结维护**：仅保留对已有 Creative Hub 线程历史与 V1 作品兼容的最小维护，不再新增 V2 导演功能、开书能力或改书能力。
- **V2 运行边界**：`server/src/app/director/entry/agentTools.ts` 已显式拦截旧工具操作 V2 作品，并引导回到 `/lab/director/:novelId`。
- **新能力归属**：
  - 从零对话式开书：`server/src/app/director/bookOpeningAgent/`（路由 `/novels/opening-chat`）
  - 全书持续改书、台账维护、整段未写大纲重排与持久纠偏：`server/src/app/director/bookEditAgent/`（V2 导演工作台顶栏抽屉）
  - 阶段审核门局部讨论：`server/src/app/director/revisions/`（角色阵容/分卷/章纲/正文确认门）

详情见架构文档：[agent-entrypoints-ownership.md](../../../docs/wiki/architecture/agent-entrypoints-ownership.md)。
