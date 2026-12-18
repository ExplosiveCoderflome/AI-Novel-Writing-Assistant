# 后端测试基础设施

本仓库的长期业务逻辑主要在 [`server/tests/`](../../server/tests/) 下，使用 **Node 内置 `node:test`** 与 **`node:assert/strict`**。默认测试入口会先构建 `@ai-novel/shared` 与 `@ai-novel/server`，再运行日常快速测试。

## 运行方式

```bash
# 在仓库根目录，使用 Node 24，并先执行 pnpm install --frozen-lockfile

# 和 Server Quality 工作流一致的交付验证
pnpm verify:delivery

# 只构建并验证真实 HTTP 链路
pnpm test:e2e

# 日常快速测试
pnpm test

# 仅运行后端快速测试
pnpm --filter @ai-novel/server test

# 已经构建过时，只运行后端快速测试文件
pnpm --filter @ai-novel/server test:node

# 运行真实 Prisma / 迁移 / 兼容性等重型集成测试
pnpm --filter @ai-novel/server test:integration

# 完整测试入口：后端快速测试 + 后端集成测试 + 客户端测试
pnpm test:all

# 仅运行客户端 node:test 合约测试
pnpm test:client
```

单次只跑某一文件示例：

```bash
cd server && pnpm run build && node --test tests/chapterLifecycleState.test.js
```

后端快速测试由 [`server/scripts/run-tests.cjs`](../../server/scripts/run-tests.cjs) 维护分组。默认 `test` 会排除真实 SQLite 链路、迁移烟测、RAG 兼容导入、提示词治理扫描等重型文件；这些文件仍由 `test:integration` 和 `test:all` 覆盖。`test:all` 只构建一次 shared/server，再依次运行 fast 与 integration，不重复执行构建。

fast 沿用最多 4 个文件的并发上限，不为提速继续增加并行负载；integration 最多并发 2 个独立进程，真实 SQLite 文件不会共享进程。`server/scripts/test-batches.json` 只登记已经联合验证、不依赖独立模块状态或全局环境的测试批次，这些批次用 Node 自带的 `--test-isolation=none` 串行运行以减少进程启动。未登记的文件继续按文件隔离进程，新增测试默认不在批次中；凡使用真实 SQLite、替换模块缓存、修改全局环境或依赖独立根钩子的文件都不得加入批次。清单中的 `serialFiles` 用于有子进程超时或严格耗时断言的敏感文件，它们单独按文件串行运行。

客户端测试使用 Node 24 的 `--experimental-strip-types` 直接运行 TypeScript 源测试，不需要单独构建客户端。

## 从验收条件到自动检查

`pnpm verify:delivery` 先构建 shared、按 SQLite schema 生成 Prisma Client 并构建 server，再执行服务端代码规则、边界与关键单测、隔离集成回归、客户端类型与关键契约，最后运行 API 端到端测试。任一环节失败都会返回非零退出码。它是 PR 的关键路径检查，不是 `pnpm test:all`、浏览器验收或真实供应商联调。使用 PostgreSQL 开发时，请在独立检出目录运行，或在验证后按原配置重新生成 Prisma Client。

为跨层改动先写出一个用户能够观察的结果，再选择能发现不同错误的测试。以“迟到的编辑不能覆盖锁定正文”为例：

| 层次 | 验证内容 | 示例 |
| --- | --- | --- |
| 单测与边界 | 只改正文允许标题先变，混合编辑不能用旧版本；写入失败不通知镜像与检索 | [编辑策略和端口](../../server/tests/chapterOptimisticConcurrency.test.js) |
| SQLite 集成 | 在读取后、写入前插入锁章操作，验证正文、版本和任务数均未变化 | [条件写入和事务回滚](../../server/tests/novelProduction/manualChapterSaveSqlite.test.js) |
| API 端到端 | 从客户端视角发起请求，检查冲突、重启读回和解锁续写，不以数据库方法调用次数代替结果 | [章节编辑](../../server/tests/e2e/chapterEditingApi.test.js) |

将新 API 场景放入 `server/tests/e2e/**/*.test.js`，使用 [隔离服务夹具](../../server/tests/e2e/isolatedApi.cjs)。它们自动进入 `test:e2e`、服务端 integration 与 all，不进入 fast。若相同源码对应的构建已通过，可用 `pnpm --filter @ai-novel/server test:e2e` 复用产物。故障诊断见[服务端质量门禁](../wiki/debugging/server-quality-gate.md)。

## 覆盖重点

现有用例已覆盖包括但不限于：结构化 LLM 解析与降级（[`structuredInvoke.test.js`](../../server/tests/structuredInvoke.test.js)）、导演运行时与 Worker（[`directorRuntimeStore.test.js`](../../server/tests/directorRuntimeStore.test.js)、[`directorWorker.test.js`](../../server/tests/directorWorker.test.js)）、小说工作流恢复（[`novelWorkflowRecoveryNormalization.test.js`](../../server/tests/novelWorkflowRecoveryNormalization.test.js)）、提示词治理注册（[`prompting-governance.test.js`](../../server/tests/prompting-governance.test.js)）。

新增纯函数或状态时，请在 `tests/` 下增加对应 `*.test.js`，保持与既有风格一致：**先 `pnpm run build`**，再 **`require("../dist/...")`** 引用编译产物。

## 与其它质量门禁

根目录 `pnpm typecheck` / `pnpm lint` 与各包脚本互补；大改动Director/Prisma 时务必本地跑通 `pnpm test` 后再提交。
