# 故事宏观规划

`index.ts` 提供规划 Tab，旧入口保持兼容。`StoryEngineStudio` 展示主线骨架与就绪度，`StoryMacroEditableField` 保留阅读和编辑草稿，`fields.ts` 提供字段目录、锁定/重生成动作以及纯文本与样式能力。

字段目录的 label 与 placeholder 只用于显示；field、模型正文、锁定表、约束和故事状态是原始合同。显示文字读取当前语言，不能把译文写入故事字段。编辑器内部 draft 不随 label 或 placeholder 更新重新初始化，语言也不能改变就绪度、重生成禁用条件或任何回调。

`fields/text.ts` 的列表序列化与表单样式保持纯函数，不依赖翻译。输入中的空行、模型诊断、阶段名称和规则正文保留原文；只有明确的固定显示来源才可本地化。
