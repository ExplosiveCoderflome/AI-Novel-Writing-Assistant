# 单章可插拔阶段流水线（Stage Pipeline + Route Profile）

本目录将单章生产编排为“声明式路线（`ChapterRouteProfile`）+ 可插拔阶段模块（`ChapterStageModule`）”，用于支撑后续持续新增生成路线、写作前后扩展步骤与独立 AI 模块，同时保持核心决策器纯函数化和预算/取消钩子统一。

## 目录职责

- `types.ts`：路线配置、阶段模块接口、单章运行上下文与执行轨迹定义。
- `routeProfiles.ts`：内置路线表（`standard`、`fast_draft`、`imitation`、`manual_write`、`manual_repair`、`manual_review`）与 `before/after` 扩展槽展开。
- `stageRegistry.ts`：阶段注册表，支持按 ID 注册、覆盖与克隆扩展。
- `builtinStages.ts`：内置五段标准阶段（`prepare`、`draft`、`review_and_repair`、`commit`、`reconcile`），复用 `ChapterWritingGraph` 续写与 `decision/` 纯决策器。
- `stageRunner.ts`：按展开后的阶段顺序执行，记录 `stageTrace` 并汇总最终结果。

## 如何新增路线或模块

1. 实现一个 `ChapterStageModule`（声明唯一 `id`、`shouldRun`、`execute`，中间数据放入 `state.extensions`）。
2. 通过 `customStages` 注册，并在 `ChapterRouteProfile.stages` 或 `extensions.before / extensions.after` 挂载到目标阶段前后。
3. 核心调度器与 `decision/` 纯决策器无需改动。
