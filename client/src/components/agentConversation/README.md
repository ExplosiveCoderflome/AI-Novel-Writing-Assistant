# 创作讨论界面

`AgentConversation` 持有会话展开、输入、提交重试身份和流预览；adapter 持有原业务路由、查询身份和请求。`AgentThinking` 只展示模型返回的思考或 token 说明。固定控件使用 `agentConversation` 语言资源，模型回复、思考文字、阶段原文和接口诊断保持来源内容。

讨论起点的 `label` 是界面文案，`text` 是预填的创作请求。语言切换只能改变 label，不能翻译 text、替换已输入草稿或触发发送。起点按钮以原始请求文字保持 React 身份，不能以译后的标签作为 key。

语言不能进入 adapter queryKey、流 URL、请求去重身份或续问 parentResultId。一次失败提交在语言切换后重试，仍复用原 requestId 与原始 requestText。展示组件不得借语言切换重置展开结果或采纳选择。
