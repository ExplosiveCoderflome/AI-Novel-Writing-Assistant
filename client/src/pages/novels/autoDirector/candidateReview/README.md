# 开书候选讨论边界

候选选择通过 `candidateScope` 的稳定批次与候选身份绑定，讨论草稿按 `active.key` 保存。候选切换、下一轮准备、宽度布局和焦点恢复不能依赖译文。轮次标签与原书名保持保存内容，固定的方案序号、助手说明和表单标签在渲染时本地化。

字段、建议状态和纠偏预设的显示来自 `lib/directorPresentation`。勾选仍保存 `CandidateStoryField`，纠偏请求仍保存预设 value，用户反馈和模型建议原文不翻译。快捷问题的显示 label 与请求 text 分开，语言切换只改 label，不能改简报、追加界面语言或重发讨论。

讨论保持原 task/batch/candidate/proposal ID、`reviewRevision`、409 失效处理和查询缓存。采纳只提交已勾选字段，采纳后的回调和查询失效不依赖状态译文。共享 `candidateFieldLabel` 与 `DIRECTOR_CORRECTION_PRESETS` 继续保留原合同，不能为界面翻译修改 Prompt 提示词或 schema。
