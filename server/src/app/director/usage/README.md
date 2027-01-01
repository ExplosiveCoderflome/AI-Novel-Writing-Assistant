# 新导演调用归属

组合层包装步骤处理器，显式提供新 runId、小说及阶段，并在步骤边界通过 `runWithInvocationUsageObserver` 汇总本次步骤内观测到的模型调用总 Token（含失败但已回报用量的调用），写入 `StepResult.tokensUsed` 供运行事件（`step_finished.tokensUsed` 与 `token_usage`）记录。不得复用旧导演外键。正文作业在持久化 payload 中传递 directorNext.runId，worker 重新建立上下文；不能依赖 ALS 跨进程。台账表本身不参与预算或恢复决策。
