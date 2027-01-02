# 伏笔账本读取与同步

`getPayoffLedger` 默认只读。页面刷新、导出、规划和上下文装配遇到空账本时直接返回当前投影，既不生成内容，也不把读取失败当成空结果。

只有内部调用明确传入 `syncIfMissing: true`，且没有大纲计划、没有账项时，才尝试补同步。演示沙盒以及 `withPayoffLedgerReadScope` 内的正文准备仍禁止这类补同步。该作用域按异步调用链隔离，不影响同时发生的显式请求。

书约、分卷变更等写入路径继续显式调用 `syncLedger`。生产阶段的抽取和账本提交由 reconcile 检查点与事务消费者负责。

验证见 `tests/payoffLedgerReadScope.test.js`。
