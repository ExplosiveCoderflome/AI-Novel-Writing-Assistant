# Prompting Registry

`server/src/prompting/` 是本项目产品级 prompt 的唯一新增管理入口。

## 上下文依赖边界

- `context/promptContextRequirements.ts` 只负责从资产声明推导上下文需求，不能导入 Broker、默认 resolver registry 或业务服务。模板配置和管理目录应直接使用该叶子入口。
- `context/promptContextResolution.ts` 负责实际解析，允许装配业务 resolver，并为旧调用保留需求推导的兼容导出。不要为读取声明而依赖这个执行入口，否则模板运行时会反向加载生产投影与业务 prompt。

## Hard Rules

- 新增产品级 prompt 必须定义为 `PromptAsset`。
- 新增产品级 prompt 必须放在 `server/src/prompting/prompts/<family>/` 下。
- 新增产品级 prompt 必须在 `server/src/prompting/registry.ts` 注册。
- 新增产品级 prompt 必须进入提示词管理目录，并支持目录检索、版本查看、上下文预览和受控测试；只注册运行时资产不算完成纳管。
- 新增业务能力不得在 service 内直接拼 `systemPrompt/userPrompt` 后调用 `invokeStructuredLlm`。
- 新增业务能力不得在 service 内直接使用裸 `getLLM()` 发起产品级 prompt 调用。
- 修改到旧的未纳管 prompt 业务链路时，默认一并迁入 registry，而不是继续在原文件扩写。

## Allowed Exceptions

- `server/src/llm/structuredInvoke.ts` 内部 JSON repair prompt。
- `server/src/llm/connectivity.ts` 这类探活/连通性探针。
- 二期范围内的 `graphs/*`、`routes/chat.ts`、`services/novel/runtime/*`、以及其他流式桥接代码。

## Asset Checklist

新增 prompt 时必须同时提供：

- `id`
- `version`
- `taskType`
- `mode`
- `language`
- `contextPolicy`
- `outputSchema` 或 text 模式的 `postValidate`
- `render()`

可选但推荐同时评估：

- `repairPolicy`：控制结构化 JSON/schema repair 次数
- `semanticRetryPolicy`：控制 `postValidate` 失败后的统一语义重试次数

正文生成 Prompt 还必须提供：

- 安全的基础编辑 slots，用于调整语气、节奏、段落、对话、描写、钩子和禁用倾向；
- 高级 System / Human 模板编辑能力，支持作品范围、上下文 token、预览、测试、版本、回滚和恢复官方模板；
- required context 保护，确保角色硬事实、任务、连续性、世界规则、平台写法和风格合同不能被模板静默移除；
- PromptAsset / catalog 能力声明，禁止在前端通过固定 Prompt ID 决定是否支持高级编辑。

`PromptAsset.management` 是提示词管理能力的可信声明：

- `productPrompt` 表示该资产必须进入目录、预览和受控测试；
- `proseGeneration` 表示它属于小说正文治理门禁；
- `editModes` 声明 `readonly`、`slots`、`advanced_template`，前端只能按该能力渲染；
- `advancedTemplate.requiredContextGroups` 定义高级模板不能静默移除的正式上下文。

Workbench 将模板阅读、草稿编辑与应用范围分开：完整模板读取不需要小说，保存与版本切换仍绑定小说。未选小说的预览只使用 `workbench/` 内的示例资料，不得把示例带入正式生成；注册资产的必需上下文和 Schema 校验始终有效。维护时参见 [工作台的编辑与应用边界](../../../docs/wiki/prompts/prompt-registry-and-structured-output.md#工作台的编辑与应用边界)。

结构化正文 Prompt 使用高级模板时，自定义模板先编译，结构化输出提示随后由运行时追加，最终输出仍必须通过注册资产的 Schema。用户模板不能覆盖或删除 Schema、repair、postValidate 和输出字段合同。

## Naming

- 使用 `family.capability` 风格的 `id`
- `version` 使用 `v1`、`v2`
- 示例：
  - `audit.chapter.full@v2`
  - `world.structure.generate@v1`
  - `style.recommendation@v1`

## Runner Usage

作品调用通过 `options.novelId` 关联创作语言；尚未建书的辅助调用显式传 `options.writingLanguage`。任务执行使用冻结的语言快照，不能从界面语言推断。`PromptAsset.language` 仅表示模板语言。最终消息、预览、缓存与重试共用有效执行编译器；自然语言输出与 JSON/枚举/引用原文的边界见 [作品创作语言合同](../../../docs/wiki/prompts/novel-writing-language.md)。

- 结构化输出使用 `runStructuredPrompt`
- 纯文本输出使用 `runTextPrompt`
- 流式文本输出使用 `streamTextPrompt`
- 流式结构化输出使用 `streamStructuredPrompt`
- 调用方继续保留原 service 的 public method、数据库写入和返回 shape

说明：

- `repairPolicy` 负责 JSON 解析 / schema 校验失败后的 repair
- `semanticRetryPolicy` 负责 JSON 已合法但 `postValidate` 未通过时的再生成
- 章节检查在 `platform/llm/retries` 的请求额度上下文内执行；格式、语义、协议与模型切换共用用户设置，不能仅用最终成功策略的 repairAttempts 推断总次数。参见 [检查重试策略](../../../docs/wiki/workflows/chapter-review-retry-policy.md)。

## Migration Default

- 如果一个 prompt 还没有资产化，不要在原 service 里继续加分支。
- 先创建资产，再把 service 切到 registry + runner。
