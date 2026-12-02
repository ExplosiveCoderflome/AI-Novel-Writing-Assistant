# 世界 Prompt 边界

本模块负责参考世界、世界分层、结构补全、属性与公理建议等注册资产。资产文件声明渲染、上下文与输出合同；`world.promptTypes.ts` 声明输入，`world.promptSchemas.ts` 声明输出形状，`domain/structuredPayload.ts` 只验证已结构化结果的允许字段和对象/数组边界，不作意图识别或生成路由。

外部继续从 `world.prompts.ts` 访问资产，不导入内部结果策略。作品调用需要传递作品 ID，目标创作语言由执行层决定；参考原文、稳定 ID 与 schema 枚举保持原样。结构校验不得依赖界面译文。
