# 灵感星图的状态与显示边界

`ideaConstellationState.ts` 只负责原始灵感的选择、同类替换和创作方向轮换，`constellationLayout.ts` 只负责布局。它们不读取界面语言，不能将翻译标签写进 `DirectorIdeaConstellationSelection`。类别显示通过 `lib/directorPresentation` 公共出口获取；灵感 label/hint 和题材、推进方式的 ID 按输入原样保留。

星星以原 ID 保持身份，布局只依赖原选项与测量尺寸。语言切换不得清空收下记录、当前查看、菜单、方向轮换页或选择，也不得重新生成灵感。合成仍提交原 `{id,category,label,hint}`，同类只保留一个，未收下时使用当前查看项。

合成冲突沿用原 422 判断并保留 Error 供渲染时解析。系统错误有描述符时随当前语言显示，未知模型诊断保留原文；切换语言不重试或解除冲突。关闭限制和繁忙判断继续由原合成、生成和创作方向更新状态决定。
