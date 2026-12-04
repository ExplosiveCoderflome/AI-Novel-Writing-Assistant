# i18n 完善与验证（2026-12-02）

## 当前交付

本轮在独立工作树 `C:/code/AI-Novel-Writing-Assistant2-i18n-completion`、功能分支 `codex/i18n-completion` 完成开发，基线为 `codex/i18n-foundation` 的 `5bfbe597`。原工作树的两处未提交迁移脚本不属于本轮，未带入此工作树。

用户授权使用 `gpt-6.2-astra` 极高推理，本轮共启用 10 位子代理，按环境并发上限分批实现、验证和独立审查。开发范围为简体中文与英文界面；小说正文、AI 创作语言、用户资料、提示词执行内容和保存的业务身份沿用原规则。

本轮代码开发与代码级验证已收尾。浏览器、手机和桌面实际界面验收由用户执行，功能分支尚未进入 beta/main 的集成与发布流程。

## 完善范围

- 关闭前一份报告中 24 个文件、73 处直接界面文案候选；补齐章节编辑、短篇审校、开书、人物补充、关系图、提示词管理、世界手册和短剧制作的固定界面文案。
- 继续核验非 JSX 的显示来源，补齐手机完整导航、运行记录详情、调用预算、设置就绪检查、模型管理、连接诊断、通知事件、角色资产、图像确认、漫画制作和张力曲线提示。
- 补齐拆书与创作中枢的下一步建议、状态、范围、快捷入口和调试轨迹。快捷按钮的标签可以翻译，真正发给 AI 的内容仍使用原定义。
- 补齐自动导演驾驶舱、运行视图、跟进中心及相关抽屉的状态与动作。可选显示描述符由真实生产者提供，避免同一动作类型的不同用途被覆盖。实际事件投影也提供进度摘要与分解说明的显示身份。
- 共享校验投影覆盖已知角色资料、章节计划和编辑坐标错误；类型错误和包含/排除端点的数值边界与实际校验一致，不发送被拒输入或任意 issue 属性。
- 运行记录和设置导航使用原始状态或功能身份；分栏宽度、图谱位置、选中项、草稿和运行中请求不因界面语言变化重置。

直接 JSX 扫描仅剩语言选择中的“简体中文”自称，此项按语言识别需要保留。新增直接文案回归可防止同类遗漏重新进入界面；该扫描不代表整个源码的中文计数或全站完成百分比。

## 最终验证

| 检查 | 结果与适用范围 |
| --- | --- |
| Shared 构建 | `pnpm --filter @ai-novel/shared build` 通过，包含最新投影与校验合同。 |
| Server 构建 | `pnpm --filter @ai-novel/server build` 通过；此前报告的 Prisma 生成类型缺口在独立工作树中完成生成后消除。 |
| Web 生产构建 | `pnpm --filter @ai-novel/client build` 通过，包含 TypeScript 7 检查与 Vite 生产构建。 |
| 客户端整组回归 | 最后一轮执行 664 项，663 项通过；余下 1 项是创作中枢仍断言旧英文源码字面量的测试。该断言已修复，并在末尾补验中通过。 |
| 客户端末尾补验 | 拆书、创作中枢及基础 i18n 共 56/56 通过，覆盖最后变更、旧断言和新增行为检查。补验覆盖末尾修改及唯一失败项；整组中未受末尾修改影响的成功检查复用该轮证据，未为取得重复的完整日志重跑整组。 |
| 后端定向回归 | 98/98 通过，覆盖错误合同、知识库探测、余额、跟进解析、事件投影、书级投影及不带历史任务 ID 的路由。 |
| 桌面检查 | 桌面类型检查、构建通过；原生语言偏好、启动及弹窗测试 4/4 通过。未运行安装包打包。 |
| 差异检查 | `git diff --check` 通过。已检查新增文案、修改范围与源文件长度，触及源文件均未超过 1300 行。 |

客户端整组回归曾暴露旧测试依赖未提交本地夹具、异步调用漏 await、模块拆分后的旧源码路径与翻译前标签。对应 9 个测试文件已更新为自包含合成夹具、正确异步调用和实际模块入口；38 项检查通过，没有跳过断言。角色草稿测试另覆盖候选数量输入框及保存请求。

本轮补充了实际挂载的 Node/JSDOM 行为回归，检查语言变化后继续使用同一输入、按钮、线程和候选身份，不新增请求；保存仍发送原正文、ID、版本、范围、模型和参考资料。测试未调用真实模型。

服务端回归使用新建测试目录 `C:/Users/李皮/AppData/Local/Temp/i18n-completion-verification-XfOnrY/fixture.db`，由仓库 `initializeTemporarySqliteDatabase` 拒绝既有路径后初始化。原工作树同版本、同 Node ABI 的 better-sqlite3 原生依赖只用于测试环境准备，没有读取或重置用户数据库。

Impeccable 机械检查未报告设计规则条目；执行期间两份并行测试临时文件已经移除，工具为无法访问的文件返回了非零状态，不能把该检查作为视觉验收证据。

## 复核命令

仓库根目录：

```powershell
pnpm --filter @ai-novel/shared build
pnpm --filter @ai-novel/server build
pnpm --filter @ai-novel/client build
pnpm --filter @ai-novel/desktop build
node --test desktop/tests/i18n.test.cjs
```

客户端目录：

```powershell
node --experimental-strip-types --test --test-concurrency=4 tests/*.test.js src/**/*.test.mjs
node --experimental-strip-types --test --test-concurrency=4 tests/bookAnalysisWorkspaceViewModel.test.mjs tests/bookAnalysisWorkspaceContracts.test.mjs tests/creativeHubWorkspaceViewModel.test.mjs src/pages/creativeHub/creativeHubDesignContracts.test.mjs src/pages/creativeHub/workbenchLocaleContracts.test.mjs tests/i18n.test.js
```

服务端测试须使用新建临时 SQLite 数据库，不将回归指向作者数据目录。初始化方式见 `server/tests/testInfrastructure/tempSqliteDatabase.cjs`。

## 验收边界

- 已保存的中文正文、模型建议、资料、外部诊断和无显示来源的历史记录保留原文，界面语言不决定生成语言，也不猜测其翻译身份。
- 语言选择、英文长文案、手机导航、运行中切换、离线桌面和真实键盘操作仍需用户界面验收。本轮没有执行浏览器、截图或 Playwright 检查。
- Web 构建保留既有 Vite 配置兼容性、大体积 bundle 及上游编译指令警告；构建成功，不以这些警告扩展本轮开发范围。
- 未执行完整服务端测试、桌面安装包发布或 beta/main 推广验证，不能把本次开发提交当作公开发布。

## 长期规则

持久规则维护在 [界面语言与创作内容边界](../wiki/architecture/i18n-boundaries.md)，共享校验的模块职责维护在 `shared/types/validation/README.md`。发布说明只记录用户可见能力，测试夹具和验证入口修正不单独列入用户更新条目。


## 严格复核（同日接续）

在 `e5d07153` 上重新审查完整 i18n 基线，执行更广回归并运行隔离的生产 UI、真实 Express API 和 SQLite。

- 客户端三个测试范围 709/709 通过，失败、取消、跳过均为 0；默认命令补入根级 `.test.mjs`，避免漏掉 37 项检查。末尾阅读长度文案以 16 项定向回归补验。
- Shared/Server 构建通过；23 个后端/共享测试文件 214/214 通过。使用独立临时 SQLite、本地 HTTP 服务和真实注册器，覆盖鉴权、校验、七次余额查询、引导就绪转换、人工暂停、进度和来源不变。202 个 Prompt、30 个官方槽位的双语显示通过核对。
- 客户端最新生产构建通过；桌面构建与原生 4/4 通过。没有执行桌面安装包或真实 Electron 窗口验收。
- 浏览器使用 `scripts/acceptance/i18n/liveRuntime.cjs` 新建 `anw-i18n-browser-m8Rlwi/fixture.db`。实际完成英文刷新持久化、开书草稿中英往返保留、章节输入与修改意见保留、真实保存、重新读取、复制和 TXT 下载。SQLite 只读检查确认手改标识及中英文正文；下载文件包含同一保存正文。

本轮修复计数消息的复数选择、受控数字格式、翻译选项注入、具体错误被通用错误码覆盖、部分校验详情丢失、余额缺数据错误显示与凭证回显、官方槽位漏译、首页与折叠默认文案。预览的旧混合计数算法保持不变，英文解释汉字、英文单词与数字组的计量口径。

真实浏览器没有模型密钥，本机 Ollama 不可用。手动开书选择 AI 推荐时收到缺配置的生成失败，草稿仍保留；没有把商业模型生成、外部余额平台或线上向量库宣称为已实测。浏览器使用已构建的基线发现问题，最终修复版的进一步页面复验与后续作品创作语言功能一并进行。

严格测试不把模拟 Electron 对象或受控模型/供应商服务称为实际商业模型。最终客户端日志保存在 `%TEMP%/codex-i18n-strict-1796219229242`，后端命令与日志保存在 `%TEMP%/anw-i18n-server-contract-hflbq9`。
