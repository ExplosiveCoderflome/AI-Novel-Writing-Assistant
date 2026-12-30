# LLM 模型能力自主配置与统一配置解析专项设计

- 关联跟踪：GitHub Issue `#738`
- 核心原则：**用户有权决定自己所用模型的能力范围，项目负责准确执行这些配置，并且不能擅自增加用户的 Token 消耗。**

## 1. 问题与目标

当前系统在模型能力配置、预检与运行期解析上存在四类核心矛盾：

1. **配置权限受限**：模型管理中缺少按单模型独立配置「上下文长度」和「最大输出长度」的完整入口；`GET/PUT /model-compat/:provider` 仅针对厂商默认模型，且清除覆盖会连带清空结构化/思考等其他手动配置。
2. **隐性产品上限分散**：顶部选择器、路由校验、对话/创作中枢/拆书/提示词工作台等接口散落 `16384`、`32768`、`100000`、`200000`、`1048576` 等固定常量，导致用户明确配置的高上限被无关常量截断。
3. **预检与运行期分叉**：`POST /api/llm/model-routes/preflight` 未复用 `resolveLLMClientOptions`，导致协议（`auto` vs `openai_responses`）、输出上限（路由值 vs 模型端点上限 / 服务商默认上限）与备用目标（文本任务错误显示全局结构化备用）与真实运行结果不一致。
4. **跨模型最坏组合误拒与多处独立读数**：`productionKernel/prompts/preflight.ts` 用全目标最小窗口配全目标最大输出做跨模型检查，导致主模型 `131,072 / 16,384` 配备用模型 `32,768 / 4,096` 在单独均可容纳时被误拒；`productionKernel` 与短篇审校仅读取 `PRODUCTION_KERNEL_MODEL_WINDOWS` 环境变量，未统一读取用户保存的模型上下文配置；多进程 Worker 场景下需要保证新任务读取到最新配置。

## 2. 三层解析模型

所有预检、运行期解析、导演冻结快照与调用摘要遵循统一的三层职责分离：

| 层次 | 回答的问题 | 事实源与优先级 |
|---|---|---|
| **模型能力层** | 这个模型能做什么、上限是多少？ | 稀疏用户能力覆盖（`.capacity_override`） > 完整手动兼容覆盖（`.user_override`） > 探测结果（`.probed`） > 内置推荐值（`builtin_catalog`） > `unknown` |
| **用户配置层** | 用户希望本次任务如何调用它？ | 单次显式参数 > 任务路由配置 > 顶部/厂商默认配置（与模型能力上限严格分离） |
| **最终执行层** | 这次请求最终会怎么发送？ | 统一经 `resolveLLMClientOptions`（及其只读预检视图）收敛协议、鉴权、输出额度、备用策略与追踪字段 |

## 3. 按模型独立能力存储契约（阶段 1A）

- **模型身份隔离**：继续以 `[provider, model.toLowerCase(), host]`（`identityKey`）为唯一键，天然隔离同名模型在不同厂商或中转地址下的独立配置。
- **稀疏能力覆盖键**：新增 `modelCompatibility.v1.<identity>.capacity_override`，仅保存用户显式修改过的 `{ maxContext?: number; maxOutputTokens?: number; updatedAt: string }`。
- **字段级修改与恢复**：
  - 单独修改 `maxContext` 或 `maxOutputTokens` 只更新 `.capacity_override` 对应字段，绝不把探测出的 `structuredModes` / `thinkingToggle` 固化进 `.user_override`。
  - 单独恢复某个字段为默认值时，只移除该字段在 `.capacity_override` 与旧版 `.user_override`（若存在）中的值，完整保留其他手动兼容配置。
  - 刷新模型列表、自动/手动探测、重启应用和版本升级均不覆盖用户已保存的 `.capacity_override`。
  - 删除厂商时通过 `deleteCapabilityProfiles` 一并清理所有 `.capacity_override` 记录。

## 4. 模型上限与任务输出额度的严格分离（阶段 1B）

| 配置项 | 语义 | 规则 |
|---|---|---|
| `contextWindow`（上下文长度） | 模型能容纳的最大上下文 | 用于上下文预算检查、导演内核和短篇审校；调大不会自动扩大普通章节输入资料 |
| `maxOutputTokens`（最大输出） | 模型允许输出的能力上限 | 仅作为硬上限（`endpoint` 截断）；调大到 128K 不会自动提高普通章节的输出额度 |
| 当前任务输出额度 | 本次请求希望最多生成的 Token | 仍按任务显式值 / 路由配置 / `DEFAULT_MODEL_OUTPUT_TOKENS`（任务缺省值）计算，最后受模型 `maxOutputTokens` 约束 |
| 跟随服务商默认上限 | `useProviderDefaultOutputLimit` | OpenAI 兼容/Responses 普通、流式与结构化请求省略输出上限参数（`budgetSource: "provider_default"`）；Anthropic、导演冻结快照与需明确预留额度的路径明确提示使用数字上限 |

数值校验统一收口至共享常量 `MAX_MODEL_TOKEN_LIMIT`（正整数与安全存储上界），清理所有缺乏依据的 `16384` / `32768` / `100000` / `200000` / `1048576` 产品上限。

## 5. 预检、运行期与多进程刷新对齐（阶段 1C）

- **统一预检**：`POST /api/llm/model-routes/preflight` 复用统一的只读配置解析器，返回与运行期一致的 `requestProtocol`、`authMode`、`effectiveMaxTokens`、`budgetSource`（含 `provider_default`、`endpoint_cap`）、`contextWindow`、`maxOutputTokens` 与按任务类型区分的真实备用目标（`writer`/`chat` 读取路由备用链 `routeFallbackSettings`；结构化任务读取 `resolveStructuredFallbackPlan`）。
- **主备独立预算校验**：`productionKernel/prompts/preflight.ts` 移除跨目标 `min(window)` vs `max(outputTokens)` 误判，对每个可执行目标独立核算上下文与输出预算。
- **统一上下文窗口读取**：`productionKernel/modelPolicy/source.ts`、`productionKernel/rag/sources.ts` 和 `shortStoryAuditPolicy.ts` 在保留 `PRODUCTION_KERNEL_MODEL_WINDOWS` 兼容性的同时，统一读取用户按模型保存的 `maxContext`（绝不按模型名猜窗口；已在运行或恢复中的导演继续遵守冻结快照）。
- **多进程 Worker 刷新**：数据库保存新配置后，后台 Worker 启动新导演任务或新准备阶段强制执行新鲜度读取，确保配置变更及时生效且不影响测试桩注入。

## 6. 分阶段推进与验收标准

| 阶段 | 范围 | 优先级 |
|---|---|---|
| 阶段 0 | 补齐多协议传输与基线回归测试（OpenAI Chat / Responses / Anthropic / 自定义中转 / Ollama） | P0 |
| 阶段 1A | 开放每模型独立上下文与最大输出配置、字段级恢复与前后端接口 | P0 |
| 阶段 1B | 统一模型能力解析、清理前后端隐性固定上限、严分模型上限与任务额度 | P0 |
| 阶段 1C | 打通预检与运行期解析、修复主备误拒、统一导演/短篇窗口读取与 Worker 新鲜度 | P0 |
| 阶段 2 | 简化默认单模型与进阶路由配置界面，透明展示实际生效模型、来源与切换范围 | P0 |
| 阶段 3 | 统一备用触发规则、预算扣减、流式中途保护与评测真实归因记录 | P1 |
| 阶段 4 | 解耦 `structuredInvoke.ts` 业务反向依赖并拆分超大职责模块 | P1/P2 |

### 阶段 1 锁定验收清单（#738）

- [x] 支持每个模型独立设置上下文长度和最大输出长度。
- [x] 支持同名模型跨厂商独立配置。
- [x] 支持非默认模型直接编辑能力。
- [x] 支持单独恢复上下文或输出推荐值而不误清其他兼容配置。
- [x] 刷新模型列表、探测、重启和升级不会覆盖用户设置。
- [x] 用户填写 100 万上下文、128K 输出可正常保存与读取。
- [x] 用户明确要求 128K 输出时，不会被无关 16K/32K 常量截断。
- [x] 预检与运行期在相同输入及执行条件下采用相同配置。
- [x] 主备模型分别计算窗口及输出额度，避免跨模型最坏组合误拒。
- [x] 已运行导演继续遵守执行快照。
- [x] 修改模型能力不会自动扩大普通任务的 Token 消耗。
- [x] 不增加额外 AI 判断和付费探测调用。
