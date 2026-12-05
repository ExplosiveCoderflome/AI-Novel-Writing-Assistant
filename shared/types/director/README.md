# 导演展示类型

`presentation` 定义显示状态、看板、步骤、动作、诊断与可选文本元数据。外部继续从 `types/directorRuntime` 兼容入口导入，运行时、任务快照和执行协议仍由原模块持有。

`DirectorDisplayTextField` 只允许文本字段。模式、阶段 key、步骤状态、进度、来源、动作 type 与权限不接受翻译描述符。类型间依赖使用 type import，不引入翻译运行时或循环执行依赖。
